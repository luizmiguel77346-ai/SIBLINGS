const fs = require('fs');
const path = require('path');

const MEMORY_FILE = path.join(__dirname, 'gemmie-memory.json');
const MAX_ENTRIES = 30;

const DEFAULT_MEMORY = {
  updatedAt: null,
  topics: {},
  history: []
};

function loadMemory() {
  try {
    if (!fs.existsSync(MEMORY_FILE)) {
      saveMemory(DEFAULT_MEMORY);
      return structuredClone(DEFAULT_MEMORY);
    }

    const raw = fs.readFileSync(MEMORY_FILE, 'utf8');
    const parsed = JSON.parse(raw);

    return {
      updatedAt: parsed.updatedAt || null,
      topics: typeof parsed.topics === 'object' && parsed.topics !== null ? parsed.topics : {},
      history: Array.isArray(parsed.history) ? parsed.history.slice(-MAX_ENTRIES) : []
    };
  } catch (err) {
    console.error('[Gemmie Memory] Erro ao ler gemmie-memory.json, usando base limpa:', err.message);
    return structuredClone(DEFAULT_MEMORY);
  }
}

function saveMemory(data) {
  try {
    const payload = {
      updatedAt: new Date().toISOString(),
      topics: data.topics || {},
      history: (data.history || []).slice(-MAX_ENTRIES)
    };

    const tempFile = `${MEMORY_FILE}.tmp`;
    fs.writeFileSync(tempFile, JSON.stringify(payload, null, 2), 'utf8');
    fs.renameSync(tempFile, MEMORY_FILE);
  } catch (err) {
    console.error('[Gemmie Memory] Erro ao salvar gemmie-memory.json:', err.message);
  }
}

function appendInteraction(memory, { user, prompt, reply, channelId }) {
  memory.history.push({
    timestamp: new Date().toISOString(),
    channelId: channelId || null,
    user: user || 'Luiz',
    prompt,
    reply,
    isPeer: false
  });

  if (memory.history.length > MAX_ENTRIES) {
    memory.history = memory.history.slice(-MAX_ENTRIES);
  }

  saveMemory(memory);
}

// NOVA FUNÇÃO: Salva o que o irmão (Big Brue) falou no canal
function appendPeerMessage(memory, peerData) {
  const alreadySaved = memory.history.some(
    (h) => h.timestamp === peerData.timestamp && h.user === peerData.user
  );
  
  if (!alreadySaved) {
    memory.history.push({ ...peerData, isPeer: true });
    if (memory.history.length > MAX_ENTRIES) {
      memory.history = memory.history.slice(-MAX_ENTRIES);
    }
    saveMemory(memory);
  }
}

function formatMemoryForPrompt(memory, limit = 12) {
  const topicLines = Object.entries(memory.topics || {}).map(
    ([topic, note]) => `- ${topic}: ${note}`
  );

  const recentHistory = (memory.history || []).slice(-limit).map((item) => {
    const hora = item.timestamp ? item.timestamp.slice(11, 16) : '--:--';
    
    if (item.isPeer) {
      // Se for uma mensagem lida do canal (do irmão)
      return `[${hora}] ${item.user} disse no canal: ${item.prompt}`;
    }
    
    // Se for uma interação direta da Gemmie
    return `[${hora}] ${item.user}: ${item.prompt}\n[${hora}] Gemmie: ${item.reply}`;
  });

  const blocks = [];
  if (topicLines.length > 0) {
    blocks.push(`Notas fixas / resumos salvos:\n${topicLines.join('\n')}`);
  }
  if (recentHistory.length > 0) {
    blocks.push(`Historico salvo:\n${recentHistory.join('\n')}`);
  }

  return blocks.join('\n\n');
}

module.exports = {
  MEMORY_FILE,
  loadMemory,
  saveMemory,
  appendInteraction,
  appendPeerMessage, // Exportando a nova função
  formatMemoryForPrompt
};