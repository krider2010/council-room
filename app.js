(() => {
  const api = window.n8nWerkMod;
  const MAX_SEATS = 6;

  const state = {
    rooms: [],
    selectedRoomId: null,
    settings: { maxRounds: 3 },
    presets: [],
    draftSeats: [],
    showNewForm: false,
  };

  const els = {
    roomSelect: document.getElementById('roomSelect'),
    toggleNewBtn: document.getElementById('toggleNewBtn'),
    newRoomCard: document.getElementById('newRoomCard'),
    newRoomForm: document.getElementById('newRoomForm'),
    topicInput: document.getElementById('topicInput'),
    seatList: document.getElementById('seatList'),
    presetRow: document.getElementById('presetRow'),
    customModelInput: document.getElementById('customModelInput'),
    addCustomBtn: document.getElementById('addCustomBtn'),
    maxRoundsInput: document.getElementById('maxRoundsInput'),
    cancelNewBtn: document.getElementById('cancelNewBtn'),
    errorBanner: document.getElementById('errorBanner'),
    roomView: document.getElementById('roomView'),
    roomTopic: document.getElementById('roomTopic'),
    roomStatusBadge: document.getElementById('roomStatusBadge'),
    roomRoundInfo: document.getElementById('roomRoundInfo'),
    roomSeats: document.getElementById('roomSeats'),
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

  function labelFromModelId(modelId) {
    const preset = state.presets.find((p) => p.modelId === modelId);
    if (preset) return preset.label;
    const last = String(modelId || '').split('/').pop() || modelId;
    return last.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim() || modelId;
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

  function addDraftSeat(modelId, label) {
    const trimmed = String(modelId || '').trim();
    if (!trimmed) return;
    if (state.draftSeats.length >= MAX_SEATS) {
      showError(`Maximum ${MAX_SEATS} seats per room.`);
      return;
    }
    if (state.draftSeats.some((s) => s.modelId === trimmed)) return;
    showError('');
    state.draftSeats.push({
      modelId: trimmed,
      label: label || labelFromModelId(trimmed),
    });
    renderSeatPicker();
  }

  function removeDraftSeat(modelId) {
    state.draftSeats = state.draftSeats.filter((s) => s.modelId !== modelId);
    renderSeatPicker();
  }

  function renderSeatPicker() {
    els.seatList.innerHTML = '';
    if (state.draftSeats.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cr-muted';
      empty.textContent = 'Pick at least one model below.';
      els.seatList.appendChild(empty);
    } else {
      for (const seat of state.draftSeats) {
        const row = document.createElement('div');
        row.className = 'cr-seat-row';

        const info = document.createElement('div');
        info.className = 'cr-seat-info';
        const lbl = document.createElement('span');
        lbl.className = 'cr-seat-label';
        lbl.textContent = seat.label;
        const idEl = document.createElement('span');
        idEl.className = 'cr-seat-id';
        idEl.textContent = seat.modelId;
        info.appendChild(lbl);
        info.appendChild(idEl);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'cr-seat-remove';
        removeBtn.title = `Remove ${seat.label}`;
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', () => removeDraftSeat(seat.modelId));

        row.appendChild(info);
        row.appendChild(removeBtn);
        els.seatList.appendChild(row);
      }
    }

    els.presetRow.innerHTML = '';
    for (const preset of state.presets) {
      const already = state.draftSeats.some((s) => s.modelId === preset.modelId);
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'cr-preset-chip';
      chip.textContent = already ? `✓ ${preset.label}` : `+ ${preset.label}`;
      chip.disabled = already || state.draftSeats.length >= MAX_SEATS;
      chip.addEventListener('click', () => addDraftSeat(preset.modelId, preset.label));
      els.presetRow.appendChild(chip);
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
      const prefix = room.running ? '● ' : room.status === 'closed' ? '✓ ' : '';
      opt.textContent = `${prefix}${room.topic}`;
      if (room.id === state.selectedRoomId) opt.selected = true;
      els.roomSelect.appendChild(opt);
    }
  }

  function renderRoomView() {
    els.newRoomCard.hidden = !state.showNewForm;
    if (state.showNewForm) renderSeatPicker();

    const room = getSelectedRoom();
    if (!room) {
      els.roomView.hidden = true;
      els.emptyState.hidden = state.showNewForm;
      return;
    }

    els.emptyState.hidden = true;
    els.roomView.hidden = false;

    els.roomTopic.textContent = room.topic;
    els.roomStatusBadge.textContent = room.running
      ? 'Running…'
      : room.status === 'open'
        ? 'Open'
        : 'Closed';
    els.roomStatusBadge.className = `werk-badge ${
      room.running ? 'cr-badge-info' : room.status === 'open' ? 'cr-badge-ok' : ''
    }`;
    els.roomRoundInfo.textContent = `Round ${room.round}/${room.maxRounds}`;

    els.roomSeats.innerHTML = '';
    for (const seat of room.seats || []) {
      const badge = document.createElement('span');
      badge.className = 'cr-badge';
      badge.title = seat.modelId;
      badge.textContent = seat.label;
      els.roomSeats.appendChild(badge);
    }

    els.transcript.innerHTML = '';
    if (!room.messages || room.messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cr-muted';
      empty.style.padding = '12px 4px';
      empty.textContent = 'No messages yet. Add context below or click "Run Round" to start.';
      els.transcript.appendChild(empty);
    } else {
      for (const msg of room.messages) {
        const card = document.createElement('article');
        const cls = msg.error ? 'cr-msg-error' : !msg.modelId ? 'cr-msg-human' : '';
        card.className = `cr-msg ${cls}`.trim();

        const head = document.createElement('div');
        head.className = 'cr-msg-head';

        const senderWrap = document.createElement('div');
        senderWrap.className = 'cr-msg-sender';
        senderWrap.appendChild(document.createTextNode(msg.sender || 'Unknown'));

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
    renderRoomSelect();
    renderRoomView();
  }

  async function refreshState() {
    try {
      showError('');
      const data = await api.rpc('getState');
      state.rooms = Array.isArray(data.rooms) ? data.rooms : [];
      state.settings = data.settings || state.settings;
      state.presets = Array.isArray(data.presets) ? data.presets : [];
      if (state.draftSeats.length === 0 && Array.isArray(data.defaultSeats)) {
        state.draftSeats = data.defaultSeats.map((s) => ({
          modelId: s.modelId,
          label: s.label,
        }));
      }
      if (state.settings.maxRounds) {
        els.maxRoundsInput.value = String(state.settings.maxRounds);
      }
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

  els.addCustomBtn.addEventListener('click', () => {
    const val = els.customModelInput.value.trim();
    if (!val) return;
    addDraftSeat(val);
    els.customModelInput.value = '';
  });

  els.customModelInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      els.addCustomBtn.click();
    }
  });

  els.roomSelect.addEventListener('change', () => {
    state.selectedRoomId = els.roomSelect.value || null;
    renderRoomView();
  });

  els.newRoomForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const topic = els.topicInput.value.trim();
    if (!topic) return;
    if (state.draftSeats.length === 0) {
      showError('Select at least one model seat.');
      return;
    }
    const maxRounds = Number(els.maxRoundsInput.value) || 3;

    try {
      const res = await api.rpc('createRoom', {
        topic,
        seats: state.draftSeats,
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
        sender: 'You',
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
        workspaceId: api.context?.workspaceId,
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
