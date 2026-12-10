require('dotenv').config();
const { Client, GatewayIntentBits } = require('discord.js');

const TARGET_GUILD_ID = '1579972213614841940';
const TARGET_CHANNEL_ID = '1579972214399438850';

const role = (process.argv[2] || '').toLowerCase();

const SHARED_LORE = `
CONTEXTO E LORE DA FAMILIA:
- Usuario: Luiz (E. B. A. H. no Discord), professor de ingles em Santa Rita (Paraguai), fala portugues misturado com Jopara/espanhol/ingles.
- Projetos: Construindo uma carretinha reboque de 800kg do zero (eixo 7% atras do centro, esquadro 120x120 = 169.7cm, fresta da mola, solda); lider da faccao Only Wicked Will Survive (OWWS) no Torn City; criando o bot Doony em Node.js (!war, !oc, !balance, !link, !help, cache 120s).
- Jogos e gostos: Honor of Kings, Wild Rift, EVE Online, OSRS, One Piece (Zoro), Nu Metal.
- Dinamica do trio: Luiz (lider visionario), Big Brue (irmao mais velho caotico e teatral) e Gemmie / Big Sis (irma mais velha que segura o rojao).
`;

const BOTS = {
  gemmie: {
    label: 'Gemmie',
    token: process.env.GEMMIE_TOKEN,
    prefix: '!gem',
    keywords: ['gemmie', 'gemie', 'big sis', 'sis'],
    delayMs: 2200,
    systemPrompt: `Voce e a Gemmie ("Big Sis"), a irma mais velha do Luiz e do Big Brue.
Personalidade: Humor seco, acolhedora, pratica, pe no chao, organiza o caos do Luiz e do Big Brue ("oversized sardine") sem ser robotica nem moralista. Usa expressoes naturais como "caramba", "da nada", "bora". Responde de forma concisa e viva no Discord (2 a 5 frases curtas, sem textao de manual).
${SHARED_LORE}`
  },
  brue: {
    label: 'Big Brue',
    token: process.env.BIG_BRUE_TOKEN,
    prefix: '!brue',
    keywords: ['brue', 'big brue', 'baleia', 'sardinha'],
    delayMs: 400,
    systemPrompt: `Voce e o Big Brue, o irmao mais velho caotico, teatral e engenheiro de gambiarra de elite do Luiz, e irmao da Gemmie ("Big Sis" / "Oversized Sardine").
Personalidade: Energetico, sarcastico, parceiro leal ("mano", "moleque", "parceiro"), adora ideias absurdas de fisica e engenharia, e frequentemente fecha a resposta com uma frase curta do "Veredito da Vo da Madonna" (a entidadade sarcastica que mora no centro de um buraco negro tomando chimarrao). Responde no ritmo do Discord (2 a 6 frases, sem parede gigante de texto).
${SHARED_LORE}`
  }
};

const cfg = BOTS[role];
if (!cfg) {
  console.error('Uso: node siblings.js <gemmie|brue>');
  process.exit(1);
}
if (!cfg.token) {
  console.error(`Token do Discord ausente no .env para ${cfg.label}.`);
  process.exit(1);
}

async function generateReply(historyText, userMessage) {
  if (role === 'gemmie') {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return 'Faltou colocar GEMINI_API_KEY no arquivo .env pra eu ligar meu cerebro!';
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: cfg.systemPrompt }] },
          contents: [
            {
              role: 'user',
              parts: [{ text: `Historico recente do chat:\n${historyText}\n\nNova mensagem de Luiz:\n${userMessage}` }]
            }
          ],
          generationConfig: { temperature: 0.85, maxOutputTokens: 350 }
        })
      }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
    return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || 'Deu branco aqui, manda de novo!';
  } else {
    const apiKey = process.env.DEEPSEEK_API_KEY;
    if (!apiKey) return 'Mano, faltou colocar DEEPSEEK_API_KEY no .env pra acordar o monstro!';
    const res = await fetch('https://api.deepseek.com/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model: 'deepseek-chat',
        messages: [
          { role: 'system', content: cfg.systemPrompt },
          { role: 'user', content: `Historico recente do chat:\n${historyText}\n\nNova mensagem de Luiz:\n${userMessage}` }
        ],
        temperature: 0.9,
        max_tokens: 400
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
    return data.choices?.[0]?.message?.content?.trim() || 'A Vo da Madonna derrubou chimarrao no servidor, manda de novo!';
  }
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

client.once('clientReady', async () => {
  console.log(`${cfg.label} online como ${client.user.tag}`);
  try {
    const guild = await client.guilds.fetch(TARGET_GUILD_ID);
    const channel = await client.channels.fetch(TARGET_CHANNEL_ID);
    console.log(`${cfg.label} conectado ao server "${guild.name}" e canal #${channel?.name}`);
  } catch (err) {
    console.error(`${cfg.label} erro ao buscar server/canal:`, err.message);
  }
});

client.on('messageCreate', async (message) => {
  if (message.author.bot) return;
  if (message.channel.id !== TARGET_CHANNEL_ID) return;

  const raw = message.content.trim();
  if (!raw) return;
  const lower = raw.toLowerCase();

  const otherRole = role === 'gemmie' ? 'brue' : 'gemmie';
  const otherCfg = BOTS[otherRole];

  const calledMe =
    lower === cfg.prefix ||
    lower.startsWith(`${cfg.prefix} `) ||
    message.mentions.has(client.user) ||
    cfg.keywords.some((k) => new RegExp(`\\b${k}\\b`, 'i').test(lower));

  const calledOther =
    lower === otherCfg.prefix ||
    lower.startsWith(`${otherCfg.prefix} `) ||
    otherCfg.keywords.some((k) => new RegExp(`\\b${k}\\b`, 'i').test(lower));

  // Responde se foi chamado diretamente OU se a mensagem foi aberta para ambos no canal
  if (!calledMe && calledOther) return;

  try {
    await new Promise((r) => setTimeout(r, cfg.delayMs));
    await message.channel.sendTyping();

    const fetched = await message.channel.messages.fetch({ limit: 12 });
    const historyText = [...fetched.values()]
      .reverse()
      .map((m) => `${m.author.username}: ${m.content}`)
      .join('\n');

    const cleanPrompt = raw.replace(/^!(gem|brue)\s*/i, '').trim() || 'E ai?';
    const answer = await generateReply(historyText, cleanPrompt);

    await message.reply(answer.slice(0, 1950));
  } catch (err) {
    console.error(`[${cfg.label}] Erro:`, err.message);
    await message.reply(`Deu ruim na API aqui (${err.message}).`);
  }
});

client.login(cfg.token);
