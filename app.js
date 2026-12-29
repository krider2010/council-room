(() => {
  const api = window.n8nWerkMod;
  const MAX_SEATS = 6;

  const state = {
    rooms: [],
    selectedRoomId: null,
    settings: { maxRounds: 3 },
    catalog: [],
    draftSeats: [],
    showNewForm: false,
    dropdownOpen: false,
    activeIndex: 0,
  };

  const els = {
    roomSelect: document.getElementById('roomSelect'),
    toggleNewBtn: document.getElementById('toggleNewBtn'),
    newRoomCard: document.getElementById('newRoomCard'),
    newRoomForm: document.getElementById('newRoomForm'),
    topicInput: document.getElementById('topicInput'),
    seatCount: document.getElementById('seatCount'),
    seatList: document.getElementById('seatList'),
    modelCombobox: document.getElementById('modelCombobox'),
    modelSearchInput: document.getElementById('modelSearchInput'),
    modelDropdown: document.getElementById('modelDropdown'),
    anonymousInput: document.getElementById('anonymousInput'),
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
    stopRoundBtn: document.getElementById('stopRoundBtn'),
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

  function providerFromModelId(modelId) {
    const known = state.catalog.find((m) => m.modelId === modelId);
    if (known?.provider) return known.provider;
    const id = String(modelId || '');
    if (id.startsWith('claude-subscription/')) return 'Claude';
    if (id.startsWith('chatgpt-subscription/')) return 'ChatGPT';
    if (id.startsWith('openrouter/')) return 'OpenRouter';
    const first = id.split('/')[0];
    return first ? first.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Custom';
  }

  function labelFromModelId(modelId) {
    const known = state.catalog.find((m) => m.modelId === modelId);
    if (known) return known.label;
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

  function getFilteredCatalog(rawQuery) {
    const q = String(rawQuery || '').trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const selectedIds = new Set(state.draftSeats.map((s) => s.modelId));

    const matches = state.catalog
      .map((item) => {
        const haystack = `${item.label} ${item.provider} ${item.modelId}`.toLowerCase();
        const added = selectedIds.has(item.modelId);
        if (tokens.length === 0) {
          return { ...item, added, score: added ? 10 : 0 };
        }
        if (!tokens.every((t) => haystack.includes(t))) return null;
        const startsName = item.label.toLowerCase().startsWith(q) ? 0 : 1;
        const inName = item.label.toLowerCase().includes(q) ? 0 : 1;
        return { ...item, added, score: (added ? 20 : 0) + startsName * 2 + inName };
      })
      .filter(Boolean)
      .sort((a, b) => a.score - b.score);

    const exactExists = matches.some((m) => m.modelId.toLowerCase() === q);
    const trimmed = String(rawQuery || '').trim();
    if (trimmed && !exactExists && (trimmed.includes('/') || matches.length === 0)) {
      matches.push({
        label: `Use custom ID "${trimmed}"`,
        provider: trimmed.includes('/') ? providerFromModelId(trimmed) : 'Custom',
        modelId: trimmed,
        added: selectedIds.has(trimmed),
        isCustom: true,
      });
    }

    return matches;
  }

  function setDropdownOpen(open) {
    state.dropdownOpen = Boolean(open) && state.draftSeats.length < MAX_SEATS;
    els.modelDropdown.hidden = !state.dropdownOpen;
    els.modelSearchInput.setAttribute('aria-expanded', state.dropdownOpen ? 'true' : 'false');
    if (state.dropdownOpen) {
      renderModelDropdown();
    }
  }

  function addDraftSeat(modelId, label) {
    const trimmed = String(modelId || '').trim();
    if (!trimmed) return;
    if (state.draftSeats.length >= MAX_SEATS) {
      showError(`Maximum ${MAX_SEATS} seats per room.`);
      setDropdownOpen(false);
      return;
    }
    if (state.draftSeats.some((s) => s.modelId === trimmed)) return;
    showError('');
    state.draftSeats.push({
      modelId: trimmed,
      label: label || labelFromModelId(trimmed),
    });
    els.modelSearchInput.value = '';
    state.activeIndex = 0;
    renderSeatPicker();
    if (state.draftSeats.length >= MAX_SEATS) {
      setDropdownOpen(false);
    } else if (state.dropdownOpen) {
      renderModelDropdown();
    }
  }

  function removeDraftSeat(modelId) {
    state.draftSeats = state.draftSeats.filter((s) => s.modelId !== modelId);
    renderSeatPicker();
    if (state.dropdownOpen) renderModelDropdown();
  }

  function renderModelDropdown() {
    const items = getFilteredCatalog(els.modelSearchInput.value);
    els.modelDropdown.innerHTML = '';

    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cr-dropdown-empty';
      empty.textContent = 'No matching models. Type a full Werk model ID to add it.';
      els.modelDropdown.appendChild(empty);
      return;
    }

    const selectableIndices = items
      .map((item, idx) => (!item.added ? idx : -1))
      .filter((idx) => idx >= 0);

    if (selectableIndices.length > 0 && !selectableIndices.includes(state.activeIndex)) {
      state.activeIndex = selectableIndices[0];
    }

    items.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'option';
      btn.className = 'cr-dropdown-item';
      if (item.added) btn.classList.add('is-added');
      if (idx === state.activeIndex && !item.added) btn.classList.add('is-active');
      btn.disabled = item.added;

      const top = document.createElement('div');
      top.className = 'cr-dropdown-top';

      const name = document.createElement('span');
      name.className = 'cr-dropdown-name';
      name.textContent = item.label;

      const tag = document.createElement('span');
      tag.className = 'cr-provider-tag';
      tag.textContent = item.added ? 'Added' : item.provider;

      top.appendChild(name);
      top.appendChild(tag);

      const idEl = document.createElement('span');
      idEl.className = 'cr-dropdown-id';
      idEl.textContent = item.isCustom ? 'Custom Werk model ID' : item.modelId;

      btn.appendChild(top);
      btn.appendChild(idEl);

      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        if (item.added) return;
        addDraftSeat(item.modelId, item.isCustom ? labelFromModelId(item.modelId) : item.label);
      });

      btn.addEventListener('mouseenter', () => {
        if (item.added) return;
        state.activeIndex = idx;
        for (const el of els.modelDropdown.querySelectorAll('.cr-dropdown-item')) {
          el.classList.remove('is-active');
        }
        btn.classList.add('is-active');
      });

      els.modelDropdown.appendChild(btn);
    });
  }

  function renderSeatPicker() {
    els.seatCount.textContent = `${state.draftSeats.length}/${MAX_SEATS}`;
    els.modelSearchInput.disabled = state.draftSeats.length >= MAX_SEATS;
    els.modelSearchInput.placeholder =
      state.draftSeats.length >= MAX_SEATS
        ? `Max ${MAX_SEATS} seats reached`
        : 'Search models (Fable, Grok, DeepSeek…)';

    els.seatList.innerHTML = '';
    if (state.draftSeats.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cr-muted';
      empty.textContent = 'Search below to add 1–6 models.';
      els.seatList.appendChild(empty);
    } else {
      for (const seat of state.draftSeats) {
        const row = document.createElement('div');
        row.className = 'cr-seat-row';
        row.title = seat.modelId;

        const main = document.createElement('div');
        main.className = 'cr-seat-main';

        const lbl = document.createElement('span');
        lbl.className = 'cr-seat-label';
        lbl.textContent = seat.label;

        const tag = document.createElement('span');
        tag.className = 'cr-provider-tag';
        tag.textContent = providerFromModelId(seat.modelId);

        main.appendChild(lbl);
        main.appendChild(tag);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'cr-seat-remove';
        removeBtn.title = `Remove ${seat.label}`;
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', () => removeDraftSeat(seat.modelId));

        row.appendChild(main);
        row.appendChild(removeBtn);
        els.seatList.appendChild(row);
      }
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

    const activeSet = new Set(Array.isArray(room.activeSeats) ? room.activeSeats : []);
    const activeNames = (room.seats || [])
      .filter((s) => activeSet.has(s.id))
      .map((s) => s.label);

    els.roomTopic.textContent = room.topic;
    els.roomStatusBadge.textContent = room.running
      ? activeNames.length > 0
        ? `Thinking (${activeNames.length})…`
        : 'Running…'
      : room.status === 'open'
        ? 'Open'
        : 'Closed';
    els.roomStatusBadge.className = `werk-badge ${
      room.running ? 'cr-badge-info' : room.status === 'open' ? 'cr-badge-ok' : ''
    }`;
    const anonNote = room.anonymous ? ' · Anonymous' : '';
    const thinkingNote =
      room.running && activeNames.length > 0 ? ` · Waiting on ${activeNames.join(', ')}` : '';
    els.roomRoundInfo.textContent = `Round ${room.round}/${room.maxRounds}${anonNote}${thinkingNote}`;

    els.roomSeats.innerHTML = '';
    (room.seats || []).forEach((seat, idx) => {
      const badge = document.createElement('span');
      const isThinking = activeSet.has(seat.id);
      badge.className = `cr-badge ${isThinking ? 'cr-badge-thinking' : ''}`.trim();
      badge.title = seat.modelId;
      const alias = room.anonymous ? ` (${String.fromCharCode(65 + idx)})` : '';
      badge.textContent = `${isThinking ? '● ' : ''}${seat.label}${alias}`;
      els.roomSeats.appendChild(badge);
    });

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
        if (msg.seatAlias) {
          const aliasBadge = document.createElement('span');
          aliasBadge.className = 'cr-provider-tag';
          aliasBadge.textContent = msg.seatAlias;
          senderWrap.appendChild(aliasBadge);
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
    const isRunning = Boolean(room.running);
    els.runRoundBtn.hidden = isRunning;
    els.runRoundBtn.disabled = isClosed || isRunning;
    els.stopRoundBtn.hidden = !isRunning;
    els.closeBtn.textContent = isClosed ? 'Reopen' : 'Close';
    els.draftBtn.disabled = !room.messages || room.messages.filter((m) => !m.error).length === 0;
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
      state.catalog = Array.isArray(data.catalog)
        ? data.catalog
        : Array.isArray(data.presets)
          ? data.presets
          : [];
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

  els.modelSearchInput.addEventListener('focus', () => {
    state.activeIndex = 0;
    setDropdownOpen(true);
  });

  els.modelSearchInput.addEventListener('input', () => {
    state.activeIndex = 0;
    setDropdownOpen(true);
  });

  els.modelSearchInput.addEventListener('keydown', (e) => {
    const items = getFilteredCatalog(els.modelSearchInput.value);
    const selectable = items
      .map((item, idx) => (!item.added ? idx : -1))
      .filter((idx) => idx >= 0);

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!state.dropdownOpen) {
        setDropdownOpen(true);
        return;
      }
      if (selectable.length === 0) return;
      const pos = selectable.indexOf(state.activeIndex);
      state.activeIndex = selectable[(pos + 1) % selectable.length];
      renderModelDropdown();
      els.modelDropdown.querySelector('.cr-dropdown-item.is-active')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (selectable.length === 0) return;
      const pos = selectable.indexOf(state.activeIndex);
      state.activeIndex = selectable[(pos - 1 + selectable.length) % selectable.length];
      renderModelDropdown();
      els.modelDropdown.querySelector('.cr-dropdown-item.is-active')?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!state.dropdownOpen) {
        setDropdownOpen(true);
        return;
      }
      const chosen = items[state.activeIndex] || items[selectable[0]];
      if (chosen && !chosen.added) {
        addDraftSeat(chosen.modelId, chosen.isCustom ? labelFromModelId(chosen.modelId) : chosen.label);
      }
    } else if (e.key === 'Escape') {
      if (state.dropdownOpen) {
        e.preventDefault();
        setDropdownOpen(false);
      }
    }
  });

  document.addEventListener('mousedown', (e) => {
    if (state.dropdownOpen && !els.modelCombobox.contains(e.target)) {
      setDropdownOpen(false);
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
        anonymous: Boolean(els.anonymousInput?.checked),
      });
      els.topicInput.value = '';
      state.showNewForm = false;
      if (Array.isArray(res?.catalog)) {
        state.catalog = res.catalog;
      }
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

  els.stopRoundBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    showError('');
    try {
      const res = await api.rpc('stopRoom', { roomId: room.id });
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
