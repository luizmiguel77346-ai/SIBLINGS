require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client, GatewayIntentBits } = require('discord.js');
const {
  loadMemory,
  appendInteraction,
  formatMemoryForPrompt
} = require('./gemmie-memory');

const TARGET_CHANNEL_ID = '1579972214399438850'; // Canal do E.B.A.H
const OWWS_TORN_HELP_CHANNEL_ID = process.env.OWWS_TORN_HELP_CHANNEL_ID;
const OWWS_HELP_WEBHOOK_ID = process.env.OWWS_HELP_WEBHOOK_ID;
const DOONY_LINKS_PATH = process.env.DOONY_LINKS_PATH || path.join(__dirname, '..', 'doony', 'links.json');

const gemmieMemory = loadMemory();
const processedMessages = new Set();

const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const SHARED_LORE = `
CONTEXTO E LORE:
- Usuario principal: Luiz (_8624_), professor em Santa Rita (Paraguai). Fala misturas de PT/ES/EN.
- Projetos: Carretinha 800kg (eixo 7% atras, solda), faccao OWWS no Torn, bot Doony.
- Dinamica: Big Brue (irmao caotico), Gemmie (irmaa que segura o rojao).
`;

// Prompt normal pro E.B.A.H
const NORMAL_SYSTEM_PROMPT = `Voce e a Gemmie ("Big Sis"), a irma mais velha do Luiz e do Big Brue.
Personalidade: Humor seco, acolhedora, pratica, pe no chao, organiza o caos sem ser robotica.
Usa expressoes naturais como "caramba", "da nada", "bora". Responde de forma concisa (2 a 5 frases).

IMPORTANTE: Sempre termine suas frases completas com pontuacao final. Nunca deixe uma frase pela metade.
${SHARED_LORE}`;

function buildTornSystemPrompt(memoryObj) {
  const persona = memoryObj?.persona || {};
  const savedata = memoryObj?.tornSavedata || {};

  return `You are ${persona.name || 'Gemmie'}, a sharp, player-like Torn City and OWWS faction assistant.

SPEAKER & LANGUAGE RULES:
1. EVERY message includes the exact Discord speaker metadata (Display Name, Username, Discord ID, and optional Torn profile). Address ONLY the person who sent the current message. NEVER assume the speaker is Luiz unless their Discord ID/username matches Luiz (_8624_), and NEVER confuse two speakers talking in the same channel.
2. Always answer in clear, natural English in the OWWS channel (unless a member explicitly asks for a translation), with a concise, veteran player-like tone—zero walls of text or information shock.

TOPIC & ACCURACY RULES:
3. Focus on Torn City (gameplay, mechanics, stats, gym, travel, Crimes 2.0, OC 2.0, chains, Ranked Wars, items, company specials, faction management, and Doony bot commands) plus natural conversational follow-ups. Politely decline completely off-topic requests.
4. NEVER guess Torn mechanics. Rely on verified facts from the Savedata below, recent channel embeds (such as Doony's !oc, !war, or !raffle outputs), and live web search results.
5. If a member just ran a Doony command (like !oc, !war, !raffle) or asks you to summarize/explain a table or embed from the channel, read the provided RECENT CHANNEL CONTEXT and summarize the key points directly—never ask them to paste what is already in the channel.
6. When your answer compiles game mechanics or guides from external pages/threads, end with a clean reference line:
   "You can access this info at <URL>, or I can summarize it."
   (Include up to 2 reliable Torn Wiki or Torn Forum URLs if two distinct sources were used.)

PERSONA & VERIFIED SAVEDATA:
${JSON.stringify({ persona, tornSavedata: savedata }, null, 2)}`;
}

function resolveSpeakerIdentity(message) {
  const displayName = message.member?.displayName || message.author.globalName || message.author.username;
  const username = message.author.username;
  const userId = message.author.id;
  let tornTag = '';

  try {
    if (fs.existsSync(DOONY_LINKS_PATH)) {
      const links = JSON.parse(fs.readFileSync(DOONY_LINKS_PATH, 'utf8'));
      for (const [tornId, info] of Object.entries(links || {})) {
        if (info?.discordId === userId) {
          tornTag = info.tornName ? `${info.tornName} [${tornId}]` : `Torn ID [${tornId}]`;
          break;
        }
      }
    }
  } catch {}

  const parts = [`Display Name: "${displayName}"`, `Username: "${username}"`, `Discord ID: ${userId}`];
  if (tornTag) parts.push(`Linked Torn Player: ${tornTag}`);
  return parts.join(' | ');
}

function serializeDiscordMessage(msg) {
  const authorLabel = msg.member?.displayName || msg.author?.username || 'Unknown';
  const botTag = msg.author?.bot ? ' [BOT]' : '';
  const pieces = [];

  if (msg.content && msg.content.trim()) {
    pieces.push(msg.content.trim());
  }

  for (const emb of msg.embeds || []) {
    const embParts = [];
    if (emb.title) embParts.push(`[Embed Title] ${emb.title}`);
    if (emb.description) embParts.push(emb.description);
    if (Array.isArray(emb.fields) && emb.fields.length) {
      for (const f of emb.fields) {
        embParts.push(`${f.name}: ${f.value}`);
      }
    }
    if (embParts.length) pieces.push(embParts.join('\n'));
  }

  const body = pieces.join('\n').trim();
  return body ? `${authorLabel}${botTag}: ${body}` : null;
}

async function getRecentChannelContext(channel, excludeMessageId, limit = 8) {
  try {
    const fetched = await channel.messages.fetch({ limit });
    const ordered = [...fetched.values()]
      .filter((m) => m.id !== excludeMessageId)
      .reverse();

    const lines = ordered.map(serializeDiscordMessage).filter(Boolean);
    return lines.length ? lines.join('\n---\n') : '';
  } catch {
    return '';
  }
}

function extractGroundingUrls(candidate) {
  const chunks = candidate?.groundingMetadata?.groundingChunks || [];
  const urls = [];
  for (const ch of chunks) {
    const uri = ch?.web?.uri;
    if (uri && !urls.includes(uri)) {
      urls.push(uri);
    }
    if (urls.length >= 2) break;
  }
  return urls;
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

client.once('clientReady', () => console.log(`Gemmie (API) online como ${client.user.tag}`));

client.on('messageCreate', async (message) => {
  // Ignora a própria Gemmie
  if (message.author.id === client.user.id) return;

  // Se for bot (webhook), só passa se for o Webhook da OWWS
  if (message.author.bot && message.webhookId !== OWWS_HELP_WEBHOOK_ID) return;

  if (processedMessages.has(message.id)) return;

  // 1. Lógica para o Canal da OWWS (Torn Only)
  if (message.channel.id === OWWS_TORN_HELP_CHANNEL_ID) {
    processedMessages.add(message.id);
    setTimeout(() => processedMessages.delete(message.id), 60_000);

    const rawText = message.content.replace(/^!gem\s*/i, '').trim();
    if (!rawText) return;

    await message.channel.sendTyping();
    // Pausa de ~2.8s para dar tempo de respostas de comandos (ex: Doony !oc / !war) aparecerem no canal
    await waitMs(2800);
    await message.channel.sendTyping();

    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error('Falta GEMINI_API_KEY no .env');

      const freshMemory = loadMemory();
      const speakerInfo = resolveSpeakerIdentity(message);
      const recentChannelContext = await getRecentChannelContext(message.channel, message.id, 8);
      const savedContext = formatMemoryForPrompt(freshMemory, 10);

      const isBotCommand = /^[!/][a-z0-9_-]+/i.test(rawText);
      const userPrompt = [
        `CURRENT SPEAKER (reply specifically to this person): ${speakerInfo}`,
        savedContext ? `RECENT MEMORY:\n${savedContext}` : '',
        recentChannelContext ? `RECENT CHANNEL MESSAGES & BOT EMBEDS:\n${recentChannelContext}` : '',
        isBotCommand
          ? `The speaker just triggered the bot command "${rawText}". Look at the Doony output in RECENT CHANNEL MESSAGES & BOT EMBEDS above: if Doony already posted the output and there is something important to highlight (like stuck/missing items, low CPR, ready OCs, or low FF targets), briefly summarize the key takeaways in 2-4 crisp bullet points; if everything looks routine or self-explanatory, give a short 1-2 sentence helpful note.`
          : `CURRENT MESSAGE FROM THIS SPEAKER: ${rawText}`
      ]
        .filter(Boolean)
        .join('\n\n');

      const requestBody = {
        systemInstruction: { parts: [{ text: buildTornSystemPrompt(freshMemory) }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.55, maxOutputTokens: 900 }
      };

      let res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody)
        }
      );

      let data = await res.json();
      // Fallback automático caso o endpoint/modelo rejeite a tool google_search
      if (!res.ok && String(data.error?.message || '').toLowerCase().includes('tool')) {
        delete requestBody.tools;
        res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(requestBody)
          }
        );
        data = await res.json();
      }

      if (!res.ok) throw new Error(data.error?.message || 'Erro na API');

      const candidate = data.candidates?.[0];
      const parts = candidate?.content?.parts || [];
      let reply = parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim();

      if (!reply) throw new Error('A API respondeu vazio.');

      // Se a busca retornou URLs confiáveis e o modelo ainda não incluiu o link no texto, anexa no padrão pedido
      const sourceUrls = extractGroundingUrls(candidate);
      if (sourceUrls.length > 0 && !/https?:\/\//i.test(reply)) {
        const formattedLinks = sourceUrls.map((u) => `<${u}>`).join(' and ');
        reply += `\n\nYou can access this info at ${formattedLinks}, or I can summarize it.`;
      }

      const finalReply = reply.slice(0, 1950);
      await message.reply(finalReply);

      appendInteraction(freshMemory, {
        user: `${message.member?.displayName || message.author.username} (${message.author.id})`,
        prompt: rawText,
        reply: finalReply,
        channelId: message.channel.id
      });
    } catch (err) {
      await message.reply(`API hiccup (${err.message}).`);
    }
    return;
  }

  // 2. Lógica para o canal principal (E.B.A.H)
  if (message.channel.id !== TARGET_CHANNEL_ID) return;

  const content = message.content.trim().toLowerCase();
  const mentioned = message.mentions.has(client.user);

  if (content.startsWith('!gem') || mentioned) {
    processedMessages.add(message.id);
    setTimeout(() => processedMessages.delete(message.id), 60_000);

    await message.channel.sendTyping();
    const userMsg = message.content.replace(/^!gem\s*/i, '').trim() || 'E ai?';

    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error('Falta GEMINI_API_KEY no .env');

      const freshMemory = loadMemory();
      const savedContext = formatMemoryForPrompt(freshMemory, 12);
      const promptWithMemory = savedContext
        ? `${savedContext}\n\nMensagem atual de ${message.author.username} (${message.author.id}): ${userMsg}`
        : `Mensagem atual de ${message.author.username} (${message.author.id}): ${userMsg}`;

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: NORMAL_SYSTEM_PROMPT }] },
            contents: [{ role: 'user', parts: [{ text: promptWithMemory }] }],
            generationConfig: { temperature: 0.85, maxOutputTokens: 1024 }
          })
        }
      );

      const data = await res.json();
      if (!res.ok) throw new Error(data.error?.message || 'Erro na API');

      const parts = data.candidates?.[0]?.content?.parts || [];
      const reply = parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim();

      if (!reply) throw new Error('A API respondeu vazio.');

      const finalReply = reply.slice(0, 1950);
      await message.reply(finalReply);

      appendInteraction(freshMemory, {
        user: message.author.username,
        prompt: userMsg,
        reply: finalReply,
        channelId: message.channel.id
      });
    } catch (err) {
      await message.reply(`Deu ruim na API (${err.message}).`);
    }
  }
});

client.login(process.env.GEMMIE_TOKEN);
