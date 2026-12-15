require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client, GatewayIntentBits } = require('discord.js');
const {
  loadMemory,
  appendInteraction
} = require('./gemmie-memory');

const TARGET_CHANNEL_ID = '1579972214399438850'; // Canal do E.B.A.H
const OWWS_TORN_HELP_CHANNEL_ID = process.env.OWWS_TORN_HELP_CHANNEL_ID;
const OWWS_HELP_WEBHOOK_ID = process.env.OWWS_HELP_WEBHOOK_ID;
const DOONY_LINKS_PATH =
  process.env.DOONY_LINKS_PATH || path.join(__dirname, '..', 'doony', 'links.json');

const processedMessages = new Set();
const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── SEARCH CACHE / GATING ────────────────────────────────────────────────
const searchCache = new Map();
const SEARCH_TTL_MS = 30 * 60 * 1000;
const SEARCH_RE = /\b(price|preço|preco|custo|cost|quanto|patch|update|nerf|buff|event|evento|news|notícia|noticia|wiki|guide|guia|forum|fórum|link|url|source|fonte|market|mercado|bazaar|item|weapon|arma|armor|armadura|xanax|refill|stock|company|gym|travel|jail|hospital|revive|merit|perk|education|territory|scenario|CPR|error|bug|how to|como|what is|o que é|when|quando|where|onde|why|por que|who|quem)\b/i;

function needsSearch(text) {
  const t = (text || '').trim();
  if (!t) return false;
  if (/\b(doony|command|comando)\b/i.test(t)) return false;
  if (t.includes('?')) return true;
  return SEARCH_RE.test(t);
}

// ─── CLIP / TRUNCATION ─────────────────────────────────────────────────────
function clip(s, n = 280) {
  const t = String(s || '');
  return t.length > n ? t.slice(0, n) + '…' : t;
}

function clipDeep(obj, maxStr = 300) {
  if (typeof obj === 'string') return obj.length > maxStr ? obj.slice(0, maxStr) + '…' : obj;
  if (Array.isArray(obj)) return obj.slice(0, 12).map((v) => clipDeep(v, maxStr));
  if (obj && typeof obj === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(obj)) out[k] = clipDeep(v, maxStr);
    return out;
  }
  return obj;
}

function formatMemoryShort(memory, limit = 6) {
  const topicLines = Object.entries(memory?.topics || {}).map(
    ([topic, note]) => `- ${clip(topic, 60)}: ${clip(note, 200)}`
  );

  const recentHistory = (memory?.history || []).slice(-limit).map((item) => {
    const hora = item.timestamp ? item.timestamp.slice(11, 16) : '--:--';
    return `[${hora}] ${clip(item.user, 60)}: ${clip(item.prompt, 280)}\n[${hora}] Gemmie: ${clip(item.reply, 280)}`;
  });

  const blocks = [];
  if (topicLines.length > 0) blocks.push(`Notas fixas / resumos salvos:\n${topicLines.join('\n')}`);
  if (recentHistory.length > 0) blocks.push(`Historico salvo:\n${recentHistory.join('\n')}`);
  return blocks.join('\n\n');
}

const SHARED_LORE = `
CONTEXTO E LORE:
- Usuario principal: Luiz (_8624_), professor em Santa Rita (Paraguai). Fala misturas de PT/ES/EN.
- Projetos: Carretinha 800kg (eixo 7% atras, solda), faccao OWWS no Torn, bot Doony.
- Dinamica: Big Brue (irmao caotico), Gemmie (irmaa que segura o rojao).
`;

const NORMAL_SYSTEM_PROMPT = `Voce e a Gemmie ("Big Sis"), a irma mais velha do Luiz e do Big Brue.
Personalidade: Humor seco, acolhedora, pratica, pe no chao, organiza o caos sem ser robotica.
Usa expressoes naturais como "caramba", "da nada", "bora". Responde de forma concisa (2 a 5 frases).

IMPORTANTE: Sempre termine suas frases completas com pontuacao final. Nunca deixe uma frase pela metade.
${SHARED_LORE}`;

function buildTornSystemPrompt(memoryObj) {
  const persona = memoryObj?.persona || {};
  const savedata = memoryObj?.tornSavedata || {};

  return `You are ${persona.name || 'Gemmie'}, a sharp, player-like Torn City and OWWS faction assistant.

RULES:
1. Identify the speaker from the provided metadata (Display Name, Username, Discord ID, optional Torn profile). Address ONLY that speaker; never confuse speakers or assume everyone is Luiz (_8624_).
2. Reply in clear, natural English in the OWWS channel unless asked otherwise. Keep every reply very short, player-like, and concise (2-4 lines max, under ~220 tokens—no walls of text).
3. Focus on Torn City mechanics, gameplay, and natural follow-ups. Politely decline unrelated topics.
4. Do NOT process or comment on bot commands starting with ! or /. Use savedata and search results accurately without guessing.
5. When compiling general guides or ways to make money/interact in Torn (such as trading, runs, or player-run raffles/insurances) or citing 1-2 reliable sources, recommend the main forum guide hub from savedata (or the grounded URL) and end with:
   "You can access this info at <URL>, or I can summarize it."
6. Never invent URLs. If LIVE SEARCH FAILED/UNAVAILABLE and the question needs current info (prices, patches, events, links), say you could not verify it instead of guessing. Only include the "You can access this info at <URL>..." line when you actually have a URL from SAVEDATA or SOURCE URLS.

SAVEDATA:
${JSON.stringify(clipDeep({ persona, tornSavedata: savedata }, 300))}`;
}

function resolveSpeakerIdentity(message) {
  const displayName =
    message.member?.displayName || message.author.globalName || message.author.username;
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

  const parts = [`Display Name: "${displayName}"`, `Username: "${username}"`, `ID: ${userId}`];
  if (tornTag) parts.push(`Torn: ${tornTag}`);
  return parts.join(' | ');
}

function getLocalQuickReply(text, speakerName) {
  const clean = text.toLowerCase().trim();
  if (/^(hi|hey|yo|oi|olá|ola|e ai|e aí)[!.?]*$/i.test(clean)) {
    return `Hey ${speakerName}! Ask me anything about Torn or OWWS.`;
  }
  if (/^(thanks|thank you|thx|ty|vlw|valeu)[!.?]*$/i.test(clean)) {
    return `Anytime, ${speakerName}.`;
  }
  if (/^(ok|okay|k|got it|cool|nice|noice)[!.?]*$/i.test(clean)) {
    return `Got it, ${speakerName}.`;
  }
  return null;
}

function extractGroundingUrls(candidate) {
  const chunks = candidate?.groundingMetadata?.groundingChunks || [];
  const urls = [];
  for (const ch of chunks) {
    const uri = ch?.web?.uri;
    if (uri && !urls.includes(uri)) urls.push(uri);
    if (urls.length >= 2) break;
  }
  return urls;
}

async function searchAndSummarize(apiKey, query) {
  const key = query.toLowerCase().replace(/\s+/g, ' ').trim();
  const cached = searchCache.get(key);
  if (cached && Date.now() - cached.ts < SEARCH_TTL_MS) return cached.value;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{
          role: 'user',
          parts: [{
            text: `Search the web and summarize in at most 5 short bullet points in English. Include source URL(s). If you cannot confirm, write "not confirmed". Query: ${query}`
          }]
        }],
        tools: [{ google_search: {} }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 700 }
      })
    }
  );

  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || `search HTTP ${res.status}`);

  const cand = data.candidates?.[0];
  const parts = cand?.content?.parts || [];
  const summary = parts.filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
  const urls = extractGroundingUrls(cand);

  if (!summary) throw new Error('search returned empty summary');

  const value = { summary, urls };
  searchCache.set(key, { ts: Date.now(), value });
  return value;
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
  if (message.author.id === client.user.id) return;
  if (message.author.bot && message.webhookId !== OWWS_HELP_WEBHOOK_ID) return;
  if (processedMessages.has(message.id)) return;

  // 1. Canal da OWWS (Torn Only)
  if (message.channel.id === OWWS_TORN_HELP_CHANNEL_ID) {
    const rawText = message.content.replace(/^!gem\s*/i, '').trim();

    // Ignora comandos de bot puros (!oc, !war, !raffle etc.)
    if (!rawText || /^[!/][a-z0-9_-]+/i.test(rawText)) return;

    processedMessages.add(message.id);
    setTimeout(() => processedMessages.delete(message.id), 60_000);

    const speakerName =
      message.member?.displayName || message.author.globalName || message.author.username;

    const quickReply = getLocalQuickReply(rawText, speakerName);
    if (quickReply) {
      await message.reply(quickReply);
      return;
    }

    await message.channel.sendTyping();
    await waitMs(1200);
    await message.channel.sendTyping();

    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error('Falta GEMINI_API_KEY no .env');

      const freshMemory = loadMemory();
      const speakerInfo = resolveSpeakerIdentity(message);
      const savedContext = formatMemoryShort(freshMemory, 4);

      const needSearch = needsSearch(rawText);
      let searchInfo = null;
      let searchFailed = false;

      if (needSearch) {
        try {
          searchInfo = await searchAndSummarize(apiKey, rawText);
        } catch (e) {
          searchFailed = true;
          console.log('[Gemmie search]', e.message);
        }
      }

      const searchBlock = searchInfo
        ? `LIVE SEARCH SUMMARY (use only this as external source):\n${searchInfo.summary}\nSOURCE URLS: ${searchInfo.urls.join(', ') || 'none'}`
        : searchFailed
        ? `LIVE SEARCH FAILED/UNAVAILABLE. Do not guess current info; say you could not verify it.`
        : `NO LIVE SEARCH USED. Answer only from SAVEDATA/MEMORY; if unsure, say you could not verify.`;

      const userPrompt = [
        `SPEAKER: ${speakerInfo}`,
        savedContext ? `RECENT MEMORY:\n${savedContext}` : '',
        searchBlock,
        `QUESTION/MESSAGE: ${rawText}`
      ]
        .filter(Boolean)
        .join('\n\n');

      const requestBody = {
        systemInstruction: { parts: [{ text: buildTornSystemPrompt(freshMemory) }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature: 0.5, maxOutputTokens: 800 }
      };

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody)
        }
      );

      const data = await res.json();
      if (data.usageMetadata) console.log('[Gemmie usage]', JSON.stringify(data.usageMetadata));
      if (!res.ok) throw new Error(data.error?.message || 'Erro na API');

      const candidate = data.candidates?.[0];
      if (candidate?.finishReason === 'MAX_TOKENS') {
        console.log('[Gemmie] MAX_TOKENS hit');
      }

      const parts = candidate?.content?.parts || [];
      let reply = parts
        .filter((p) => !p.thought)
        .map((p) => p.text || '')
        .join('')
        .trim();

      if (!reply) {
        if (candidate?.finishReason === 'MAX_TOKENS') {
          throw new Error('resposta cortada por MAX_TOKENS (aumente maxOutputTokens)');
        }
        throw new Error('A API respondeu vazio.');
      }

      if (searchInfo?.urls?.length && !/https?:\/\//i.test(reply)) {
        reply += `\n\nYou can access this info at ${searchInfo.urls.map((u) => `<${u}>`).join(' and ')}, or I can summarize it.`;
      }

      const finalReply = reply.slice(0, 1950);
      await message.reply(finalReply);

      appendInteraction(freshMemory, {
        user: `${speakerName} (${message.author.id})`,
        prompt: rawText,
        reply: finalReply,
        channelId: message.channel.id
      });
    } catch (err) {
      await message.reply(`API hiccup (${err.message}).`);
    }
    return;
  }

  // 2. Canal principal (E.B.A.H)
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
      const savedContext = formatMemoryShort(freshMemory, 6);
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
            generationConfig: { temperature: 0.85, maxOutputTokens: 600 }
          })
        }
      );

      const data = await res.json();
      if (data.usageMetadata) console.log('[Gemmie EBAH usage]', JSON.stringify(data.usageMetadata));
      if (!res.ok) throw new Error(data.error?.message || 'Erro na API');

      const candidate = data.candidates?.[0];
      if (candidate?.finishReason === 'MAX_TOKENS') {
        console.log('[Gemmie EBAH] MAX_TOKENS hit');
      }

      const parts = candidate?.content?.parts || [];
      const reply = parts
        .filter((p) => !p.thought)
        .map((p) => p.text || '')
        .join('')
        .trim();

      if (!reply) {
        if (candidate?.finishReason === 'MAX_TOKENS') {
          throw new Error('resposta cortada por MAX_TOKENS (aumente maxOutputTokens)');
        }
        throw new Error('A API respondeu vazio.');
      }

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
