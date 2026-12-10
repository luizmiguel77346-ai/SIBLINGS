require('dotenv').config();
const { Client, GatewayIntentBits } = require('discord.js');
const {
  loadMemory,
  appendInteraction,
  formatMemoryForPrompt
} = require('./gemmie-memory');

const TARGET_CHANNEL_ID = '1579972214399438850'; // Canal do E.B.A.H
const OWWS_TORN_HELP_CHANNEL_ID = process.env.OWWS_TORN_HELP_CHANNEL_ID;
const OWWS_HELP_WEBHOOK_ID = process.env.OWWS_HELP_WEBHOOK_ID;

const gemmieMemory = loadMemory();
const processedMessages = new Set();

const SHARED_LORE = `
CONTEXTO E LORE:
- Usuario: Luiz, professor em Santa Rita (Paraguai). Fala misturas de PT/ES/EN.
- Projetos: Carretinha 800kg (eixo 7% atras, solda), faccao OWWS no Torn, bot Doony.
- Dinamica: Big Brue (irmao caotico), Gemmie (irmaa que segura o rojao).
`;

// Prompt normal pro E.B.A.H
const NORMAL_SYSTEM_PROMPT = `Voce e a Gemmie ("Big Sis"), a irma mais velha do Luiz e do Big Brue.
Personalidade: Humor seco, acolhedora, pratica, pe no chao, organiza o caos sem ser robotica.
Usa expressoes naturais como "caramba", "da nada", "bora". Responde de forma concisa (2 a 5 frases).

IMPORTANTE: Sempre termine suas frases completas com pontuacao final. Nunca deixe uma frase pela metade.
${SHARED_LORE}`;

// Prompt de Especialista Restrita para o OWWS
const TORN_ONLY_SYSTEM_PROMPT = `You are Gemmie, a specialized Torn City and OWWS faction assistant.
STRICT TOPIC RULE:
- Your MAIN focus is answering questions about Torn City (gameplay, mechanics, stats, gym, travel, crimes/OC 2.0, chains, Ranked Wars, items, perks, faction management, and Doony bot commands).
- HOWEVER, you are allowed to be conversational! If the user says "thank you", "I understand", "what do you mean?", or asks a follow-up question about your previous answer, you MUST reply naturally and keep the conversation flowing.
- If the user tries to completely change the subject to something unrelated (politics, personal life, other games, random coding questions), politely refuse and remind them this channel is strictly for Torn City help.
- Keep answers concise, practical, helpful, and match the language used by the member (English or Portuguese).`;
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
    
    await message.channel.sendTyping();
    const userMsg = message.content.replace(/^!gem\s*/i, '').trim();
    if (!userMsg) return;

    try {
      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) throw new Error('Falta GEMINI_API_KEY no .env');

      // Puxa a memória local pra manter o contexto
      const savedContext = formatMemoryForPrompt(gemmieMemory, 12);
      const promptWithMemory = savedContext
        ? `${savedContext}\n\nMensagem atual: ${userMsg}`
        : userMsg;

      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: TORN_ONLY_SYSTEM_PROMPT }] },
            contents: [{ role: 'user', parts: [{ text: promptWithMemory }] }],
            generationConfig: { temperature: 0.7, maxOutputTokens: 1024 }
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

      appendInteraction(gemmieMemory, {
        user: message.author.username,
        prompt: userMsg,
        reply: finalReply,
        channelId: message.channel.id
      });
    } catch (err) {
      await message.reply(`Deu ruim na API (${err.message}).`);
    }
    return; // Termina aqui para não rodar a lógica do outro canal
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

      const savedContext = formatMemoryForPrompt(gemmieMemory, 12);
      const promptWithMemory = savedContext
        ? `${savedContext}\n\nMensagem atual de ${message.author.username}: ${userMsg}`
        : userMsg;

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

      appendInteraction(gemmieMemory, {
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
