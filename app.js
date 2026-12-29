(() => {
  const api = window.n8nWerkMod;
  const state = {
    rooms: [],
    selectedRoomId: null,
    status: { werk: true, openrouter: false, claude: false, codex: false },
    settings: { defaultBackend: 'werk', maxRounds: 3 },
    showNewForm: false,
  };

  const els = {
    statusRow: document.getElementById('statusRow'),
    roomSelect: document.getElementById('roomSelect'),
    toggleNewBtn: document.getElementById('toggleNewBtn'),
    newRoomCard: document.getElementById('newRoomCard'),
    newRoomForm: document.getElementById('newRoomForm'),
    topicInput: document.getElementById('topicInput'),
    backendSelect: document.getElementById('backendSelect'),
    openrouterSub: document.getElementById('openrouterSub'),
    claudeSub: document.getElementById('claudeSub'),
    codexSub: document.getElementById('codexSub'),
    maxRoundsInput: document.getElementById('maxRoundsInput'),
    cancelNewBtn: document.getElementById('cancelNewBtn'),
    errorBanner: document.getElementById('errorBanner'),
    roomView: document.getElementById('roomView'),
    roomTopic: document.getElementById('roomTopic'),
    roomStatusBadge: document.getElementById('roomStatusBadge'),
    roomRoundInfo: document.getElementById('roomRoundInfo'),
    roomParticipants: document.getElementById('roomParticipants'),
    transcript: document.getElementById('transcript'),
    steerForm: document.getElementById('steerForm'),
    steerInput: document.getElementById('steerInput'),
    postBtn: document.getElementById('postBtn'),
    runRoundBtn: document.getElementById('runRoundBtn'),
    draftBtn: document.getElementById('draftBtn'),
    closeBtn: document.getElementById('closeBtn'),
    deleteBtn: document.getElementById('deleteBtn'),
    emptyState: document.getElementById('emptyState'),
    emptyNewBtn: document.getElementById('emptyNewBtn'),
  };

  function showError(msg) {
    if (!msg) {
      els.errorBanner.hidden = true;
      els.errorBanner.textContent = '';
      return;
    }
    els.errorBanner.textContent = String(msg);
    els.errorBanner.hidden = false;
  }

  function formatTime(ts) {
    try {
      return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function getSelectedRoom() {
    return state.rooms.find((r) => r.id === state.selectedRoomId) || null;
  }

  function upsertRoom(room) {
    if (!room || !room.id) return;
    const idx = state.rooms.findIndex((r) => r.id === room.id);
    if (idx >= 0) {
      state.rooms[idx] = room;
    } else {
      state.rooms.unshift(room);
    }
    state.rooms.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!state.selectedRoomId) {
      state.selectedRoomId = room.id;
    }
  }

  function renderStatus() {
    const items = [
      { label: 'Werk Models', ok: state.status.werk, okText: 'Ready', badText: 'Unavailable' },
      { label: 'Claude CLI', ok: state.status.claude, okText: 'Ready', badText: 'Missing' },
      { label: 'Codex CLI', ok: state.status.codex, okText: 'Ready', badText: 'Missing' },
      { label: 'OpenRouter API', ok: state.status.openrouter, okText: 'Key set', badText: 'No key' },
    ];
    els.statusRow.innerHTML = '';
    for (const item of items) {
      const span = document.createElement('span');
      span.className = `cr-badge ${item.ok ? 'cr-badge-ok' : 'cr-badge-warn'}`;
      const dot = document.createElement('span');
      dot.className = 'cr-dot';
      span.appendChild(dot);
      span.appendChild(document.createTextNode(`${item.label}: ${item.ok ? item.okText : item.badText}`));
      els.statusRow.appendChild(span);
    }
  }

  function renderRoomSelect() {
    els.roomSelect.innerHTML = '';
    if (state.rooms.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No rooms';
      els.roomSelect.appendChild(opt);
      els.roomSelect.disabled = true;
      return;
    }
    els.roomSelect.disabled = false;
    for (const room of state.rooms) {
      const opt = document.createElement('option');
      opt.value = room.id;
      const prefix = room.running ? '[Running] ' : room.status === 'closed' ? '[Closed] ' : '';
      opt.textContent = `${prefix}${room.topic}`;
      if (room.id === state.selectedRoomId) opt.selected = true;
      els.roomSelect.appendChild(opt);
    }
  }

  function senderClass(msg) {
    if (msg.error) return 'cr-msg-error';
    const s = String(msg.sender || '').toLowerCase();
    if (s.includes('openrouter')) return 'cr-msg-openrouter';
    if (s.includes('claude')) return 'cr-msg-claude';
    if (s.includes('codex')) return 'cr-msg-codex';
    return 'cr-msg-human';
  }

  function renderRoomView() {
    const room = getSelectedRoom();
    els.newRoomCard.hidden = !state.showNewForm;

    if (!room) {
      els.roomView.hidden = true;
      els.emptyState.hidden = state.showNewForm;
      return;
    }

    els.emptyState.hidden = true;
    els.roomView.hidden = false;

    els.roomTopic.textContent = room.topic;
    els.roomStatusBadge.textContent = room.running
      ? 'Running round...'
      : room.status === 'open'
        ? 'Open'
        : 'Closed';
    els.roomStatusBadge.className = `cr-badge ${
      room.running ? 'cr-badge-info' : room.status === 'open' ? 'cr-badge-ok' : ''
    }`;

    els.roomRoundInfo.textContent = `Round ${room.round} / ${room.maxRounds}`;
    els.roomParticipants.innerHTML = '';
    for (const p of room.participants || []) {
      const badge = document.createElement('span');
      badge.className = 'cr-badge';
      badge.textContent = p;
      els.roomParticipants.appendChild(badge);
    }

    els.transcript.innerHTML = '';
    if (!room.messages || room.messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cr-muted';
      empty.style.padding = '12px 4px';
      empty.textContent = 'No messages yet. Post context below or click "Run Round" to start sparring.';
      els.transcript.appendChild(empty);
    } else {
      for (const msg of room.messages) {
        const card = document.createElement('article');
        card.className = `cr-msg ${senderClass(msg)}`;

        const head = document.createElement('div');
        head.className = 'cr-msg-head';

        const senderWrap = document.createElement('div');
        senderWrap.className = 'cr-msg-sender';
        senderWrap.appendChild(document.createTextNode(msg.sender || 'Unknown'));

        if (msg.role) {
          const roleBadge = document.createElement('span');
          roleBadge.className = 'cr-badge';
          roleBadge.textContent = msg.role;
          senderWrap.appendChild(roleBadge);
        }

        if (msg.agreed) {
          const agreeBadge = document.createElement('span');
          agreeBadge.className = 'cr-badge cr-badge-ok';
          agreeBadge.textContent = 'AGREE';
          senderWrap.appendChild(agreeBadge);
        }

        const time = document.createElement('span');
        time.className = 'cr-msg-time';
        time.textContent = formatTime(msg.at);

        head.appendChild(senderWrap);
        head.appendChild(time);

        const body = document.createElement('div');
        body.className = 'cr-msg-body';
        body.textContent = msg.text || '';

        card.appendChild(head);
        card.appendChild(body);
        els.transcript.appendChild(card);
      }
      els.transcript.scrollTop = els.transcript.scrollHeight;
    }

    const isClosed = room.status !== 'open';
    els.runRoundBtn.disabled = isClosed || Boolean(room.running);
    els.closeBtn.textContent = isClosed ? 'Reopen' : 'Close';
    els.draftBtn.disabled = !room.messages || room.messages.length === 0;
  }

  function render() {
    renderStatus();
    renderRoomSelect();
    renderRoomView();
  }

  async function refreshState() {
    try {
      showError('');
      const data = await api.rpc('getState');
      state.rooms = Array.isArray(data.rooms) ? data.rooms : [];
      state.status = data.status || state.status;
      state.settings = data.settings || state.settings;
      if (state.settings.maxRounds) {
        els.maxRoundsInput.value = String(state.settings.maxRounds);
      }
      if (state.settings.defaultBackend && els.backendSelect) {
        els.backendSelect.value = state.settings.defaultBackend;
      }
      updateParticipantHints();
      if (!state.selectedRoomId || !state.rooms.some((r) => r.id === state.selectedRoomId)) {
        state.selectedRoomId = state.rooms[0]?.id || null;
      }
      render();
    } catch (err) {
      showError(err?.message || String(err));
    }
  }

  els.toggleNewBtn.addEventListener('click', () => {
    state.showNewForm = !state.showNewForm;
    render();
    if (state.showNewForm) els.topicInput.focus();
  });

  els.emptyNewBtn.addEventListener('click', () => {
    state.showNewForm = true;
    render();
    els.topicInput.focus();
  });

  els.cancelNewBtn.addEventListener('click', () => {
    state.showNewForm = false;
    render();
  });

  function updateParticipantHints() {
    const mode = els.backendSelect?.value || state.settings.defaultBackend || 'werk';
    if (mode === 'werk') {
      if (els.openrouterSub) els.openrouterSub.textContent = `(Architect · ${state.settings.werkOpenrouterModel || 'Werk OpenRouter'})`;
      if (els.claudeSub) els.claudeSub.textContent = `(Critic · ${state.settings.werkClaudeModel || 'Werk Claude'})`;
      if (els.codexSub) els.codexSub.textContent = `(Devil's Advocate · ${state.settings.werkCodexModel || 'Werk GPT'})`;
    } else {
      if (els.openrouterSub) els.openrouterSub.textContent = `(Architect · ${state.settings.openrouterModel || 'OpenRouter API'})`;
      if (els.claudeSub) els.claudeSub.textContent = `(Critic · ${state.settings.claudeBin || 'claude'} CLI)`;
      if (els.codexSub) els.codexSub.textContent = `(Devil's Advocate · ${state.settings.codexBin || 'codex'} CLI)`;
    }
  }

  els.backendSelect?.addEventListener('change', updateParticipantHints);

  els.roomSelect.addEventListener('change', () => {
    state.selectedRoomId = els.roomSelect.value || null;
    renderRoomView();
  });

  els.newRoomForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const topic = els.topicInput.value.trim();
    if (!topic) return;
    const checked = Array.from(
      els.newRoomForm.querySelectorAll('input[name="participant"]:checked')
    ).map((el) => el.value);
    const maxRounds = Number(els.maxRoundsInput.value) || 3;

    try {
      const backend = els.backendSelect?.value || state.settings.defaultBackend || 'werk';
      const res = await api.rpc('createRoom', {
        topic,
        backend,
        participants: checked.length > 0 ? checked : ['openrouter', 'claude', 'codex'],
        maxRounds,
      });
      els.topicInput.value = '';
      state.showNewForm = false;
      if (res?.room) {
        upsertRoom(res.room);
        state.selectedRoomId = res.room.id;
      }
      render();
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  els.steerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const room = getSelectedRoom();
    const text = els.steerInput.value.trim();
    if (!room || !text) return;
    showError('');
    try {
      const res = await api.rpc('postMessage', {
        roomId: room.id,
        message: text,
        sender: 'Human',
        role: 'Moderator',
      });
      els.steerInput.value = '';
      if (res?.room) upsertRoom(res.room);
      render();
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  els.runRoundBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    showError('');
    try {
      const res = await api.rpc('runRound', {
        roomId: room.id,
        workspacePath: api.context?.workspacePath,
      });
      if (res?.room) upsertRoom(res.room);
      render();
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  els.draftBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    showError('');
    try {
      await api.rpc('draftPlan', {
        roomId: room.id,
        threadId: api.context?.threadId,
        workspaceId: api.context?.workspaceId,
      });
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  els.closeBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    showError('');
    try {
      const method = room.status === 'open' ? 'closeRoom' : 'reopenRoom';
      const res = await api.rpc(method, { roomId: room.id });
      if (res?.room) upsertRoom(res.room);
      render();
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  els.deleteBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    showError('');
    try {
      await api.rpc('deleteRoom', { roomId: room.id });
      state.rooms = state.rooms.filter((r) => r.id !== room.id);
      state.selectedRoomId = state.rooms[0]?.id || null;
      render();
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  api.onEvent((event, data) => {
    if (event === 'room:updated' && data?.room) {
      upsertRoom(data.room);
      render();
    } else if (event === 'room:deleted' && data?.roomId) {
      state.rooms = state.rooms.filter((r) => r.id !== data.roomId);
      if (state.selectedRoomId === data.roomId) {
        state.selectedRoomId = state.rooms[0]?.id || null;
      }
      render();
    } else if (event === 'room:error' && data?.error) {
      showError(data.error);
    }
  });

  void refreshState();
})();
