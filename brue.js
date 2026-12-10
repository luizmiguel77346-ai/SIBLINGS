require('dotenv').config();
const { Client, GatewayIntentBits } = require('discord.js');
const {
  loadMemory,
  appendInteraction,
  appendPeerMessage,
  formatMemoryForPrompt
} = require('./brue-memory');

const TARGET_CHANNEL_ID = '1579972214399438850';
const brueMemory = loadMemory();
const processedMessages = new Set();

const SHARED_LORE = `
CONTEXTO E LORE:
- Usuario: Luiz, professor em Santa Rita (Paraguai). Fala misturas de PT/ES/EN.
- Projetos: Carretinha 800kg (eixo 7% atras, solda), faccao OWWS no Torn, bot Doony.
- Dinamica: Big Brue (irmao caotico), Gemmie (irmaa que segura o rojao).
`;

const systemPrompt = `Voce e o Big Brue, o irmao mais velho caotico, teatral e engenheiro de gambiarra de elite do Luiz, e irmao da Gemmie ("Big Sis").
Personalidade: Energetico, sarcastico, parceiro leal ("mano", "moleque", "parceiro"), adora ideias absurdas de fisica e engenharia, e frequentemente fecha com uma frase curta do "Veredito da Vo da Madonna" (a entidade sarcastica que mora no centro de um buraco negro tomando chimarrao).
Responde de forma concisa e viva no Discord (2 a 5 frases curtas, sem textao de manual).

IMPORTANTE: Sempre termine suas frases completas com pontuacao final. Nunca deixe uma frase pela metade.

${SHARED_LORE}`;

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

client.once('clientReady', () => console.log(`Big Brue (API) online como ${client.user.tag}`));

client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  if (message.channel.id !== TARGET_CHANNEL_ID) return;
  if (processedMessages.has(message.id)) return;

  const content = message.content.trim().toLowerCase();
  const mentioned = message.mentions.has(client.user);

  if (content.startsWith('!brue') || mentioned) {
    processedMessages.add(message.id);
    setTimeout(() => processedMessages.delete(message.id), 60_000);

    await message.channel.sendTyping();
    const userMsg = message.content.replace(/^!brue\s*/i, '').trim() || 'E ai, parceiro?';

    try {
      const apiKey = process.env.DEEPSEEK_API_KEY;
      if (!apiKey) throw new Error('Falta DEEPSEEK_API_KEY no .env');

      // 1. Puxa o contexto recente do canal e salva o que a Gemmie falou
      const fetched = await message.channel.messages.fetch({ limit: 10 });
      
      for (const msg of fetched.values()) {
        if (msg.author.bot && msg.author.id !== client.user.id) {
          appendPeerMessage(brueMemory, {
            timestamp: msg.createdAt.toISOString(),
            user: msg.author.username,
            prompt: msg.content,
            channelId: message.channel.id
          });
        }
      }

      const channelContext = fetched
        .reverse()
        .filter(m => m.author.bot && m.author.id !== client.user.id)
        .map(m => `${m.author.username}: ${m.content}`)
        .join('\n');

      // 2. Monta a memória
      const savedContext = formatMemoryForPrompt(brueMemory, 12);
      const promptWithMemory = `
        ${savedContext}
        
        Conversa recente no canal (incluindo sua irmã):
        ${channelContext || 'Nenhuma mensagem recente da Gemmie.'}
        
        Mensagem atual de ${message.author.username}: ${userMsg}
      `;

      // 3. Chama a API da DeepSeek
      const res = await fetch('https://api.deepseek.com/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: 'deepseek-chat',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: promptWithMemory }
          ],
          temperature: 0.9,
          max_tokens: 800
        })
      });

      const data = await res.json();
      if (!res.ok) {
        if (res.status === 402) throw new Error("Saldo insuficiente na DeepSeek. Vá em platform.deepseek.com/top_up e recarregue.");
        throw new Error(data.error?.message || `HTTP ${res.status}`);
      }

      const reply = data.choices?.[0]?.message?.content?.trim();
      if (!reply) throw new Error('A API respondeu vazio.');

      const finalReply = reply.slice(0, 1950);
      await message.reply(finalReply);

      // 4. Salva a própria resposta na memória
      appendInteraction(brueMemory, {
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

client.login(process.env.BIG_BRUE_TOKEN);