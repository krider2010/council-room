(function () {
  const mod = window.n8nWerkMod || window.n8nLoopMod;
  const ctx = (mod && mod.context) || {};

  const state = {
    rooms: [],
    selectedRoomId: null,
    settings: { maxRounds: 3, preferencesFile: 'COUNCIL-PREFERENCES.md', defaultWorkspace: '' },
    workspaces: [],
    defaultSeats: [],
    presets: [],
    maxSeats: 6,
    showNewForm: false,
    roomFilter: '',
    roomStatusFilter: 'all',
    // New Room form state
    draftMode: 'decision',
    draftAccess: 'text-only',
    draftSeats: [],
    ddActiveIdx: -1,
    ddItems: [],
    contextLoaded: false,
    // Transcript UI state
    collapsedRounds: new Set(),
    lastRenderedRoomId: null,
    lastMessageCount: 0,
    unseenReplies: false,
  };

  const els = {
    roomSidebar: document.getElementById('roomSidebar'),
    sidebarNewBtn: document.getElementById('sidebarNewBtn'),
    roomFilterInput: document.getElementById('roomFilterInput'),
    roomStatusFilter: document.getElementById('roomStatusFilter'),
    roomList: document.getElementById('roomList'),
    errorBanner: document.getElementById('errorBanner'),
    newRoomCard: document.getElementById('newRoomCard'),
    closeNewBtn: document.getElementById('closeNewBtn'),
    newRoomForm: document.getElementById('newRoomForm'),
    topicInput: document.getElementById('topicInput'),
    modeSelector: document.getElementById('modeSelector'),
    optionsField: document.getElementById('optionsField'),
    optionsInput: document.getElementById('optionsInput'),
    seatCount: document.getElementById('seatCount'),
    seatList: document.getElementById('seatList'),
    modelSearchInput: document.getElementById('modelSearchInput'),
    modelDropdown: document.getElementById('modelDropdown'),
    workspaceSelect: document.getElementById('workspaceSelect'),
    accessSelector: document.getElementById('accessSelector'),
    accessDisclosure: document.getElementById('accessDisclosure'),
    providerBadges: document.getElementById('providerBadges'),
    contextPreviewInput: document.getElementById('contextPreviewInput'),
    contextMeta: document.getElementById('contextMeta'),
    autoRunInput: document.getElementById('autoRunInput'),
    anonymousInput: document.getElementById('anonymousInput'),
    maxRoundsInput: document.getElementById('maxRoundsInput'),
    cancelNewBtn: document.getElementById('cancelNewBtn'),
    createSubmitBtn: document.getElementById('createSubmitBtn'),
    roomView: document.getElementById('roomView'),
    roomTopic: document.getElementById('roomTopic'),
    roomWorkspaceBadge: document.getElementById('roomWorkspaceBadge'),
    roomModeBadge: document.getElementById('roomModeBadge'),
    roomAccessBadge: document.getElementById('roomAccessBadge'),
    roomStatusBadge: document.getElementById('roomStatusBadge'),
    roomRoundInfo: document.getElementById('roomRoundInfo'),
    roomSeatsRow: document.getElementById('roomSeatsRow'),
    runningBar: document.getElementById('runningBar'),
    runningText: document.getElementById('runningText'),
    wideDecisionHost: document.getElementById('wideDecisionHost'),
    transcript: document.getElementById('transcript'),
    newRepliesBtn: document.getElementById('newRepliesBtn'),
    postForm: document.getElementById('postForm'),
    messageInput: document.getElementById('messageInput'),
    postBtn: document.getElementById('postBtn'),
    postBtnLabel: document.getElementById('postBtnLabel'),
    postOnlyBtn: document.getElementById('postOnlyBtn'),
    autoRunBtn: document.getElementById('autoRunBtn'),
    runRoundBtn: document.getElementById('runRoundBtn'),
    stopBtn: document.getElementById('stopBtn'),
    closeBtn: document.getElementById('closeBtn'),
    deleteBtn: document.getElementById('deleteBtn'),
    emptyState: document.getElementById('emptyState'),
    emptyNewBtn: document.getElementById('emptyNewBtn'),
    decisionCardTpl: document.getElementById('decisionCardTpl'),
  };

  function rpc(method, payload) {
    if (!mod || typeof mod.rpc !== 'function') {
      return Promise.reject(new Error('Werk mod RPC bridge unavailable.'));
    }
    return mod.rpc(method, payload || {});
  }

  function showError(msg) {
    if (!msg) {
      els.errorBanner.hidden = true;
      els.errorBanner.textContent = '';
      return;
    }
    els.errorBanner.textContent = String(msg);
    els.errorBanner.hidden = false;
  }

  function providerFromId(modelId) {
    const id = String(modelId || '');
    if (id.startsWith('claude-subscription/')) return 'Claude';
    if (id.startsWith('chatgpt-subscription/')) return 'ChatGPT';
    if (id.startsWith('openrouter/')) return 'OpenRouter';
    const first = id.split('/')[0];
    return first ? first.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Custom';
  }

  function labelFromId(modelId) {
    const found = state.presets.find((p) => p.modelId === modelId);
    if (found) return found.label;
    const last = String(modelId || '').split('/').pop() || modelId;
    return last.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim() || modelId;
  }

  function formatTime(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function getSelectedRoom() {
    return state.rooms.find((r) => r.id === state.selectedRoomId) || null;
  }

  function toneClassForOutcome(outcomeState) {
    if (outcomeState === 'unanimous') return 'cr-badge-good';
    if (outcomeState === 'unresolved_conditions') return 'cr-badge-warn';
    if (outcomeState === 'stable_disagreement') return 'cr-badge-bad';
    if (outcomeState === 'in_progress') return 'cr-badge-info';
    return '';
  }

  // --- Safe Markdown Renderer (HTML-escaped first, zero XSS) ---
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatInline(escaped) {
    let s = escaped;
    // Inline code
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    // Bold
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    // Italic
    s = s.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
    // Links [text](https://...)
    s = s.replace(
      /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    return s;
  }

  function renderMarkdown(rawText) {
    const text = String(rawText || '').replace(/\r\n/g, '\n');
    const codeBlocks = [];
    const withPlaceholders = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, _lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre>`);
      return `\n@@CODEBLOCK_${idx}@@\n`;
    });

    const lines = withPlaceholders.split('\n');
    const out = [];
    let inUl = false;
    let inOl = false;
    let paraLines = [];

    const flushPara = () => {
      if (paraLines.length > 0) {
        out.push(`<p>${paraLines.map((l) => formatInline(escapeHtml(l))).join('<br>')}</p>`);
        paraLines = [];
      }
    };
    const closeLists = () => {
      if (inUl) {
        out.push('</ul>');
        inUl = false;
      }
      if (inOl) {
        out.push('</ol>');
        inOl = false;
      }
    };

    for (const line of lines) {
      const trimmed = line.trim();
      const cbMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
      if (cbMatch) {
        flushPara();
        closeLists();
        out.push(codeBlocks[Number(cbMatch[1])]);
        continue;
      }
      if (!trimmed) {
        flushPara();
        closeLists();
        continue;
      }
      const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hMatch) {
        flushPara();
        closeLists();
        const lvl = hMatch[1].length;
        out.push(`<h${lvl}>${formatInline(escapeHtml(hMatch[2]))}</h${lvl}>`);
        continue;
      }
      const bqMatch = trimmed.match(/^>\s?(.*)$/);
      if (bqMatch) {
        flushPara();
        closeLists();
        out.push(`<blockquote>${formatInline(escapeHtml(bqMatch[1]))}</blockquote>`);
        continue;
      }
      const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
      if (ulMatch) {
        flushPara();
        if (inOl) {
          out.push('</ol>');
          inOl = false;
        }
        if (!inUl) {
          out.push('<ul>');
          inUl = true;
        }
        out.push(`<li>${formatInline(escapeHtml(ulMatch[1]))}</li>`);
        continue;
      }
      const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (olMatch) {
        flushPara();
        if (inUl) {
          out.push('</ul>');
          inUl = false;
        }
        if (!inOl) {
          out.push('<ol>');
          inOl = true;
        }
        out.push(`<li>${formatInline(escapeHtml(olMatch[1]))}</li>`);
        continue;
      }
      closeLists();
      paraLines.push(line);
    }
    flushPara();
    closeLists();
    return out.join('');
  }

  function stripStructuredHeaders(text, msg) {
    if (!msg.position && !msg.condition && !msg.blocker) return text;
    const lines = String(text || '').split(/\r?\n/);
    let i = 0;
    while (i < lines.length && i < 10) {
      const s = lines[i].trim().replace(/^[-*•>\s]+/, '').replace(/^\*\*|\*\*$/g, '');
      if (!s || /^(position|condition|blocker)\s*[:\-–—]/i.test(s)) {
        i++;
      } else {
        break;
      }
    }
    const rest = lines.slice(i).join('\n').trim();
    return rest || text;
  }

  async function copyToClipboard(text, btnEl) {
    let ok = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (btnEl) {
      const span = btnEl.querySelector('span');
      const prev = span ? span.textContent : '';
      if (span) span.textContent = ok ? 'Copied!' : 'Copy failed';
      setTimeout(() => {
        if (span) span.textContent = prev;
      }, 1500);
    }
  }

  function jumpToMessage(messageId) {
    if (!messageId) return;
    const el = els.transcript.querySelector(`[data-msg-id="${CSS.escape(messageId)}"]`);
    if (!el) return;
    // Expand parent round group if collapsed
    const group = el.closest('.cr-round-group');
    if (group && group.classList.contains('is-collapsed')) {
      group.classList.remove('is-collapsed');
      const key = group.getAttribute('data-round-key');
      if (key) state.collapsedRounds.delete(key);
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('is-flash');
    void el.offsetWidth;
    el.classList.add('is-flash');
    setTimeout(() => el.classList.remove('is-flash'), 1400);
  }

  // --- New Room Form Helpers ---
  function renderProviderBadges() {
    const providers = Array.from(new Set(state.draftSeats.map((s) => providerFromId(s.modelId))));
    els.providerBadges.innerHTML = '';
    if (providers.length === 0) return;
    const prefix = document.createElement('span');
    prefix.className = 'cr-muted';
    prefix.style.fontSize = '11px';
    prefix.textContent = 'Sent to:';
    els.providerBadges.appendChild(prefix);
    providers.forEach((p) => {
      const b = document.createElement('span');
      b.className = 'cr-provider-badge';
      b.textContent = p;
      els.providerBadges.appendChild(b);
    });
  }

  function renderDraftSeats() {
    els.seatCount.textContent = `${state.draftSeats.length}/${state.maxSeats}`;
    els.seatList.innerHTML = '';
    state.draftSeats.forEach((seat, idx) => {
      const row = document.createElement('div');
      row.className = 'cr-seat-row';

      const dot = document.createElement('span');
      dot.className = `cr-seat-dot cr-dot-${idx % 6}`;

      const name = document.createElement('span');
      name.className = 'cr-seat-name';
      name.textContent = seat.label || labelFromId(seat.modelId);

      const prov = document.createElement('span');
      prov.className = 'cr-seat-provider';
      prov.textContent = providerFromId(seat.modelId);

      const idSpan = document.createElement('span');
      idSpan.className = 'cr-seat-id';
      idSpan.textContent = seat.modelId;

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'cr-seat-remove';
      rm.title = 'Remove seat';
      rm.innerHTML = '<werk-icon name="x" size="12"></werk-icon>';
      rm.addEventListener('click', () => {
        state.draftSeats.splice(idx, 1);
        renderDraftSeats();
        if (!els.modelDropdown.hidden) renderModelDropdown();
      });

      row.append(dot, name, prov, idSpan, rm);
      els.seatList.appendChild(row);
    });
    renderProviderBadges();
  }

  function addDraftSeat(modelId, label) {
    const id = String(modelId || '').trim();
    if (!id) return;
    if (state.draftSeats.length >= state.maxSeats) return;
    if (state.draftSeats.some((s) => s.modelId === id)) return;
    state.draftSeats.push({
      modelId: id,
      label: label || labelFromId(id),
    });
    renderDraftSeats();
    els.modelSearchInput.value = '';
    closeModelDropdown();
  }

  function renderModelDropdown() {
    const q = els.modelSearchInput.value.trim().toLowerCase();
    const selectedIds = new Set(state.draftSeats.map((s) => s.modelId));
    const matches = state.presets.filter((m) => {
      if (!q) return true;
      return (
        m.label.toLowerCase().includes(q) ||
        m.provider.toLowerCase().includes(q) ||
        m.modelId.toLowerCase().includes(q)
      );
    });

    const items = matches.map((m) => ({
      modelId: m.modelId,
      label: m.label,
      provider: m.provider,
      selected: selectedIds.has(m.modelId),
      custom: false,
    }));

    // Only suggest adding as custom ID when query actually looks like a provider/model ID
    const rawQ = els.modelSearchInput.value.trim();
    const looksLikeModelId = rawQ.includes('/') || rawQ.includes(':');
    if (looksLikeModelId && !items.some((i) => i.modelId.toLowerCase() === q) && !selectedIds.has(rawQ)) {
      items.push({
        modelId: rawQ,
        label: `Use custom ID: ${rawQ}`,
        provider: providerFromId(rawQ),
        selected: false,
        custom: true,
      });
    }

    state.ddItems = items;
    if (state.ddActiveIdx >= items.length) state.ddActiveIdx = items.length - 1;
    if (state.ddActiveIdx < 0 && items.length > 0) state.ddActiveIdx = 0;

    els.modelDropdown.innerHTML = '';
    if (items.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cr-dd-empty';
      empty.textContent = 'No matching models. Enter a full provider/model ID to add a custom seat.';
      els.modelDropdown.appendChild(empty);
    } else {
      items.forEach((item, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cr-dd-item';
        if (idx === state.ddActiveIdx) btn.classList.add('is-active');
        if (item.selected) btn.classList.add('is-selected');
        btn.disabled = item.selected || state.draftSeats.length >= state.maxSeats;

        const main = document.createElement('div');
        main.className = 'cr-dd-main';
        const lbl = document.createElement('span');
        lbl.className = 'cr-dd-label';
        lbl.textContent = item.label;
        const sub = document.createElement('span');
        sub.className = 'cr-dd-id';
        sub.textContent = item.modelId;
        main.append(lbl, sub);

        const prov = document.createElement('span');
        prov.className = 'cr-seat-provider';
        prov.textContent = item.selected ? 'Added' : item.provider;

        btn.append(main, prov);
        btn.addEventListener('mousedown', (e) => {
          e.preventDefault();
          if (!btn.disabled) {
            addDraftSeat(item.modelId, item.custom ? labelFromId(item.modelId) : item.label);
          }
        });
        els.modelDropdown.appendChild(btn);
      });
    }

    els.modelDropdown.hidden = false;
    els.modelSearchInput.setAttribute('aria-expanded', 'true');
  }

  function closeModelDropdown() {
    els.modelDropdown.hidden = true;
    els.modelSearchInput.setAttribute('aria-expanded', 'false');
    state.ddActiveIdx = -1;
  }

  function updateModeUI() {
    els.modeSelector.querySelectorAll('.cr-mode-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mode === state.draftMode);
    });
    const showOpts = state.draftMode === 'decision';
    els.optionsField.hidden = !showOpts;
  }

  function updateAccessUI() {
    els.accessSelector.querySelectorAll('.cr-access-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.access === state.draftAccess);
    });
    els.accessDisclosure.hidden = state.draftAccess !== 'workspace';
  }

  function renderWorkspaceSelect() {
    if (!els.workspaceSelect) return;
    const prevVal = els.workspaceSelect.value;
    els.workspaceSelect.innerHTML = '';

    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = 'Choose a workspace…';
    els.workspaceSelect.appendChild(placeholder);

    const pref = String(state.settings?.defaultWorkspace || '').trim().toLowerCase();
    let matchedPrefId = '';
    state.workspaces.forEach((ws) => {
      const opt = document.createElement('option');
      opt.value = ws.id;
      opt.textContent = ws.name;
      els.workspaceSelect.appendChild(opt);
      if (
        pref &&
        (ws.id.toLowerCase() === pref || ws.name.toLowerCase() === pref)
      ) {
        matchedPrefId = ws.id;
      }
    });

    if (prevVal && state.workspaces.some((w) => w.id === prevVal)) {
      els.workspaceSelect.value = prevVal;
    } else if (matchedPrefId) {
      els.workspaceSelect.value = matchedPrefId;
    } else {
      els.workspaceSelect.value = '';
    }
  }

  async function loadContextPreviewForWorkspace(workspaceId) {
    if (!workspaceId) {
      els.contextPreviewInput.value = '';
      els.contextMeta.textContent = 'Select a workspace above to check for preferences, or add shared context.';
      return;
    }
    els.contextMeta.textContent = 'Checking workspace preferences…';
    try {
      const preview = await rpc('previewContext', { workspaceId });
      if (preview && preview.preferencesFound) {
        els.contextPreviewInput.value = preview.preferencesText || '';
        els.contextMeta.textContent = `Loaded from ${preview.preferencesFile}. Edit or clear before starting.`;
      } else {
        els.contextPreviewInput.value = '';
        els.contextMeta.textContent = preview?.preferencesFile
          ? `No ${preview.preferencesFile} found in this workspace. Add optional shared context above.`
          : 'Add optional shared context above.';
      }
    } catch {
      els.contextMeta.textContent = 'Add optional shared context above.';
    }
  }

  async function openNewRoomForm() {
    showError('');
    state.showNewForm = true;
    state.draftMode = 'decision';
    state.draftAccess = 'text-only';
    state.draftSeats = state.defaultSeats.map((s) => ({ modelId: s.modelId, label: s.label }));
    els.topicInput.value = '';
    els.optionsInput.value = '';
    els.maxRoundsInput.value = String(state.settings.maxRounds || 3);
    els.autoRunInput.checked = true;
    els.anonymousInput.checked = false;
    if (els.workspaceSelect) els.workspaceSelect.value = '';
    renderWorkspaceSelect();
    updateModeUI();
    updateAccessUI();
    renderDraftSeats();
    renderVisibility();

    await loadContextPreviewForWorkspace(els.workspaceSelect ? els.workspaceSelect.value : '');
    setTimeout(() => els.topicInput.focus(), 30);
  }

  function closeNewRoomForm() {
    state.showNewForm = false;
    closeModelDropdown();
    renderVisibility();
  }

  // --- Rendering Rooms & Decision Card ---
  function renderRoomLists() {
    if (els.roomStatusFilter) {
      const totalCount = state.rooms.length;
      const openCount = state.rooms.filter((r) => r.status !== 'closed').length;
      const closedCount = state.rooms.filter((r) => r.status === 'closed').length;
      els.roomStatusFilter.querySelectorAll('.cr-status-tab').forEach((tab) => {
        const s = tab.dataset.status;
        tab.classList.toggle('is-active', s === state.roomStatusFilter);
        if (s === 'all') tab.textContent = `All (${totalCount})`;
        if (s === 'open') tab.textContent = `Open (${openCount})`;
        if (s === 'closed') tab.textContent = `Closed (${closedCount})`;
      });
    }

    const q = state.roomFilter.trim().toLowerCase();
    const filtered = state.rooms.filter((r) => {
      if (state.roomStatusFilter === 'open' && r.status === 'closed') return false;
      if (state.roomStatusFilter === 'closed' && r.status !== 'closed') return false;
      if (!q) return true;
      return (
        r.topic.toLowerCase().includes(q) ||
        (r.mode || '').toLowerCase().includes(q) ||
        (r.status || '').toLowerCase().includes(q) ||
        (r.decision?.outcomeLabel || '').toLowerCase().includes(q)
      );
    });

    els.roomList.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cr-dd-empty';
      empty.textContent = state.rooms.length === 0 ? 'No rooms yet' : 'No matching rooms';
      els.roomList.appendChild(empty);
      return;
    }

    filtered.forEach((r) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cr-room-item';
      if (r.status === 'closed') btn.classList.add('is-closed');
      if (r.id === state.selectedRoomId && !state.showNewForm) btn.classList.add('is-active');

      const head = document.createElement('div');
      head.className = 'cr-room-item-head';

      const topic = document.createElement('div');
      topic.className = 'cr-room-item-topic';
      topic.textContent = r.topic;

      const pill = document.createElement('span');
      pill.className = 'cr-room-pill';
      if (r.running) {
        pill.classList.add('is-running');
        pill.innerHTML = '<span class="cr-room-pill-dot"></span>Running';
      } else if (r.status === 'closed') {
        pill.classList.add('is-closed');
        pill.textContent = 'Closed';
      } else {
        pill.classList.add('is-open');
        pill.innerHTML = '<span class="cr-room-pill-dot"></span>Open';
      }
      head.append(topic, pill);

      const meta = document.createElement('div');
      meta.className = 'cr-room-item-meta';
      const left = document.createElement('span');
      left.textContent = `${r.mode || 'decision'} · R${r.round}/${r.maxRounds}`;
      const right = document.createElement('span');
      const hasHandoff = Array.isArray(r.handoffs) && r.handoffs.length > 0;
      right.textContent = hasHandoff
        ? `${r.decision?.outcomeLabel ? r.decision.outcomeLabel + ' · ' : ''}Acted`
        : r.decision?.outcomeLabel || '';
      meta.append(left, right);

      btn.append(head, meta);
      btn.addEventListener('click', () => {
        state.selectedRoomId = r.id;
        state.showNewForm = false;
        renderAll();
      });
      els.roomList.appendChild(btn);
    });
  }

  function buildDecisionCardElement(room) {
    const frag = els.decisionCardTpl.content.cloneNode(true);
    const card = frag.querySelector('.cr-decision-card');
    const dec = room.decision || {
      outcomeState: 'pending',
      outcomeLabel: 'Ready',
      outcomeDetail: '',
      tally: [],
      conditions: [],
      shifts: [],
      markdown: '',
    };

    const badge = card.querySelector('.cr-dc-state');
    badge.textContent = dec.outcomeLabel || 'Ready';
    const tone = toneClassForOutcome(dec.outcomeState);
    badge.classList.add(tone || 'cr-badge-neutral');

    card.querySelector('.cr-dc-detail').textContent = dec.outcomeDetail || '';

    // Next-steps callout when paused without unanimous convergence
    const nextBox = card.querySelector('.cr-dc-next');
    const nextText = card.querySelector('.cr-dc-next-text');
    const run1Btn = card.querySelector('.cr-dc-run1-btn');
    const add2Btn = card.querySelector('.cr-dc-add2-btn');
    const needsNudge =
      !room.running &&
      room.round > 0 &&
      (dec.outcomeState === 'unresolved_conditions' ||
        dec.outcomeState === 'stable_disagreement' ||
        (room.round >= room.maxRounds && dec.outcomeState !== 'unanimous'));
    if (needsNudge && nextBox) {
      nextBox.hidden = false;
      if (dec.outcomeState === 'unresolved_conditions') {
        nextText.textContent =
          'Auto-run paused on open conditions. Answer them in the composer below or run another round to resolve.';
      } else if (dec.outcomeState === 'stable_disagreement') {
        nextText.textContent =
          'Positions held steady across rounds. Add a new constraint below or add rounds to push past the split.';
      } else {
        nextText.textContent =
          'Reached max rounds without unanimous agreement. Steer below or add rounds to keep iterating.';
      }
      run1Btn.addEventListener('click', async () => {
        showError('');
        try {
          if (room.round >= room.maxRounds || room.status === 'closed') {
            await rpc('extendRounds', {
              roomId: room.id,
              addRounds: 1,
              runNow: true,
              autoRun: false,
            });
          } else {
            await rpc('runRound', { roomId: room.id });
          }
        } catch (err) {
          showError(err?.message || String(err));
        }
      });
      add2Btn.addEventListener('click', async () => {
        showError('');
        try {
          await rpc('extendRounds', {
            roomId: room.id,
            addRounds: 2,
            runNow: true,
            autoRun: true,
          });
        } catch (err) {
          showError(err?.message || String(err));
        }
      });
    }

    // Tally
    const tallySec = card.querySelector('.cr-dc-tally-sec');
    const tallyBox = card.querySelector('.cr-dc-tally');
    if (Array.isArray(dec.tally) && dec.tally.length > 0) {
      tallySec.hidden = false;
      const total = Math.max(1, room.seats.length);
      dec.tally.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'cr-tally-row';

        const head = document.createElement('div');
        head.className = 'cr-tally-head';
        const lbl = document.createElement('span');
        lbl.className = 'cr-tally-label';
        lbl.textContent = item.label;
        const cnt = document.createElement('span');
        cnt.className = 'cr-tally-count';
        cnt.textContent = `${item.count}/${total}`;
        head.append(lbl, cnt);

        const bar = document.createElement('div');
        bar.className = 'cr-tally-bar';
        const fill = document.createElement('div');
        fill.className = 'cr-tally-fill';
        fill.style.width = `${Math.round((item.count / total) * 100)}%`;
        bar.appendChild(fill);

        const seatsRow = document.createElement('div');
        seatsRow.className = 'cr-tally-seats';
        (item.seats || []).forEach((s) => {
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'cr-jump-chip';
          chip.textContent = s.label;
          chip.title = `Jump to ${s.label}'s argument`;
          chip.addEventListener('click', () => jumpToMessage(s.messageId));
          seatsRow.appendChild(chip);
        });

        row.append(head, bar, seatsRow);
        tallyBox.appendChild(row);
      });
    }

    // Conditions & Blockers
    const condSec = card.querySelector('.cr-dc-cond-sec');
    const condBox = card.querySelector('.cr-dc-conditions');
    if (Array.isArray(dec.conditions) && dec.conditions.length > 0) {
      condSec.hidden = false;
      dec.conditions.forEach((c) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'cr-cond-item';
        if (c.type === 'blocker') btn.classList.add('is-blocker');
        const meta = document.createElement('div');
        meta.className = 'cr-cond-meta';
        meta.textContent = `${c.type === 'blocker' ? 'Blocker' : 'Condition'} · ${c.seatLabel} (R${c.round})`;
        const body = document.createElement('div');
        body.textContent = c.text;
        btn.append(meta, body);
        btn.addEventListener('click', () => jumpToMessage(c.messageId));
        condBox.appendChild(btn);
      });
    }

    // Position shifts
    const shiftSec = card.querySelector('.cr-dc-shift-sec');
    const shiftBox = card.querySelector('.cr-dc-shifts');
    if (Array.isArray(dec.shifts) && dec.shifts.length > 0) {
      shiftSec.hidden = false;
      dec.shifts.forEach((sh) => {
        const item = document.createElement('div');
        item.className = 'cr-shift-item';
        const line = document.createElement('div');
        line.innerHTML = `<strong>${escapeHtml(sh.seatLabel)}</strong> (R${sh.fromRound}→R${sh.toRound}): ${escapeHtml(sh.fromPosition)} → <strong>${escapeHtml(sh.toPosition)}</strong>`;
        const links = document.createElement('div');
        links.className = 'cr-shift-links';
        const toBtn = document.createElement('button');
        toBtn.type = 'button';
        toBtn.className = 'cr-link-btn';
        toBtn.textContent = 'View shift';
        toBtn.addEventListener('click', () => jumpToMessage(sh.messageId));
        links.appendChild(toBtn);
        if (sh.precedingMessageId) {
          const prevBtn = document.createElement('button');
          prevBtn.type = 'button';
          prevBtn.className = 'cr-link-btn';
          prevBtn.textContent = 'Preceding turn';
          prevBtn.addEventListener('click', () => jumpToMessage(sh.precedingMessageId));
          links.appendChild(prevBtn);
        }
        item.append(line, links);
        shiftBox.appendChild(item);
      });
    }

    // Handoff trail
    const handoffsBox = card.querySelector('.cr-dc-handoffs');
    if (handoffsBox && Array.isArray(room.handoffs) && room.handoffs.length > 0) {
      handoffsBox.hidden = false;
      room.handoffs.slice(-3).reverse().forEach((h) => {
        const row = document.createElement('div');
        row.className = 'cr-dc-handoff-row';
        const info = document.createElement('span');
        const verb = h.action === 'tasks' ? 'Tasks launched' : 'Execution launched';
        info.textContent = `${verb} in ${h.workspaceName}`;
        row.appendChild(info);
        if (h.threadId) {
          const link = document.createElement('a');
          link.className = 'cr-dc-handoff-link';
          link.href = `werk://thread/${h.threadId}`;
          link.textContent = 'Open thread →';
          row.appendChild(link);
        }
        handoffsBox.appendChild(row);
      });
    }

    // Actions
    const actBtn = card.querySelector('.cr-dc-act-btn');
    if (actBtn) {
      actBtn.disabled = room.messages.length === 0 || Boolean(room.running);
      actBtn.addEventListener('click', async () => {
        try {
          showError('');
          await rpc('actOnDecision', {
            roomId: room.id,
          });
        } catch (err) {
          showError(err?.message || String(err));
        }
      });
    }

    const copyBtn = card.querySelector('.cr-dc-copy-btn');
    copyBtn.addEventListener('click', () => copyToClipboard(dec.markdown || '', copyBtn));

    const synthBtn = card.querySelector('.cr-dc-synth-btn');
    synthBtn.disabled = room.messages.length === 0;
    synthBtn.addEventListener('click', async () => {
      try {
        showError('');
        await rpc('draftPlan', {
          roomId: room.id,
        });
      } catch (err) {
        showError(err?.message || String(err));
      }
    });

    return card;
  }

  function renderTranscript(room) {
    const tEl = els.transcript;
    const isSameRoom = state.lastRenderedRoomId === room.id;
    const prevScrollTop = tEl.scrollTop;
    const distanceFromBottom = tEl.scrollHeight - (tEl.scrollTop + tEl.clientHeight);
    const wasNearBottom = !isSameRoom || distanceFromBottom < 56;
    const hadMoreMessages = isSameRoom && room.messages.length > state.lastMessageCount;

    tEl.innerHTML = '';

    if (room.messages.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cr-dd-empty';
      empty.style.padding = '20px 10px';
      empty.textContent = room.running
        ? 'Round 1 is running in parallel across all seats…'
        : 'No messages yet. Click Auto-run or 1 Round below to begin deliberation.';
      tEl.appendChild(empty);
      state.lastRenderedRoomId = room.id;
      state.lastMessageCount = 0;
      els.newRepliesBtn.hidden = true;
      return;
    }

    const seatIdxMap = new Map();
    room.seats.forEach((s, i) => seatIdxMap.set(s.id, i));

    // Group messages by round preserving chronological order
    const groups = [];
    for (const m of room.messages) {
      const rNum = typeof m.round === 'number' ? m.round : 1;
      const last = groups[groups.length - 1];
      if (!last || last.round !== rNum) {
        groups.push({ round: rNum, messages: [m] });
      } else {
        last.messages.push(m);
      }
    }

    groups.forEach((g, gIdx) => {
      const roundKey = `${room.id}:${g.round}:${gIdx}`;
      const groupEl = document.createElement('div');
      groupEl.className = 'cr-round-group';
      groupEl.setAttribute('data-round-key', roundKey);
      if (state.collapsedRounds.has(roundKey)) {
        groupEl.classList.add('is-collapsed');
      }

      const headerBtn = document.createElement('button');
      headerBtn.type = 'button';
      headerBtn.className = 'cr-round-header';
      const label =
        g.round === 0
          ? 'Context / Steering'
          : g.round === 1
            ? `Round 1 · Independent opening (${g.messages.length})`
            : `Round ${g.round} (${g.messages.length})`;
      headerBtn.textContent = label;
      headerBtn.addEventListener('click', () => {
        const collapsed = groupEl.classList.toggle('is-collapsed');
        if (collapsed) state.collapsedRounds.add(roundKey);
        else state.collapsedRounds.delete(roundKey);
      });

      const bodyEl = document.createElement('div');
      bodyEl.className = 'cr-round-body';

      g.messages.forEach((m) => {
        const card = document.createElement('article');
        card.className = 'cr-msg';
        card.setAttribute('data-msg-id', m.id);

        if (m.error) {
          card.classList.add('is-error');
        } else if (!m.seatId) {
          card.classList.add('is-user');
        } else {
          const sIdx = seatIdxMap.has(m.seatId) ? seatIdxMap.get(m.seatId) : 0;
          card.classList.add(`cr-accent-${sIdx % 6}`);
        }

        const head = document.createElement('div');
        head.className = 'cr-msg-head';

        const senderWrap = document.createElement('div');
        senderWrap.className = 'cr-msg-sender-wrap';
        const sender = document.createElement('span');
        sender.className = 'cr-msg-sender';
        sender.textContent = m.sender;
        senderWrap.appendChild(sender);
        if (m.seatAlias) {
          const alias = document.createElement('span');
          alias.className = 'cr-msg-alias';
          alias.textContent = `(${m.seatAlias})`;
          senderWrap.appendChild(alias);
        }

        const time = document.createElement('span');
        time.className = 'cr-msg-time';
        time.textContent = formatTime(m.at);
        head.append(senderWrap, time);
        card.appendChild(head);

        if (m.position || m.condition || m.blocker) {
          const tags = document.createElement('div');
          tags.className = 'cr-msg-tags';
          if (m.position) {
            const p = document.createElement('span');
            p.className = 'cr-pos-chip';
            p.textContent = `Position: ${m.position}`;
            tags.appendChild(p);
          }
          if (m.condition) {
            const c = document.createElement('span');
            c.className = 'cr-cond-chip';
            c.textContent = `Condition: ${m.condition}`;
            tags.appendChild(c);
          }
          if (m.blocker) {
            const b = document.createElement('span');
            b.className = 'cr-block-chip';
            b.textContent = `Blocker: ${m.blocker}`;
            tags.appendChild(b);
          }
          card.appendChild(tags);
        }

        const body = document.createElement('div');
        body.className = 'cr-msg-body';
        if (m.error) {
          body.textContent = m.text;
        } else {
          body.innerHTML = renderMarkdown(stripStructuredHeaders(m.text, m));
        }
        card.appendChild(body);

        // Stage 3: Honest snapshot-based Retry button on errored seat cards
        if (m.error && m.seatId) {
          const footer = document.createElement('div');
          footer.className = 'cr-msg-footer';
          const retryBtn = document.createElement('button');
          retryBtn.type = 'button';
          retryBtn.className = 'werk-btn werk-btn-ghost cr-btn-sm';
          retryBtn.disabled = Boolean(room.running);
          retryBtn.innerHTML = '<werk-icon name="rotate-ccw" size="12"></werk-icon><span>Retry seat</span>';
          retryBtn.title = 'Retry this seat using its exact original round snapshot';
          retryBtn.addEventListener('click', async () => {
            try {
              showError('');
              await rpc('retrySeat', {
                roomId: room.id,
                messageId: m.id,
              });
            } catch (err) {
              showError(err?.message || String(err));
            }
          });
          footer.appendChild(retryBtn);
          card.appendChild(footer);
        }

        bodyEl.appendChild(card);
      });

      groupEl.append(headerBtn, bodyEl);
      tEl.appendChild(groupEl);
    });

    // Preserve scroll position unless user was already at bottom
    if (wasNearBottom) {
      tEl.scrollTop = tEl.scrollHeight;
      state.unseenReplies = false;
      els.newRepliesBtn.hidden = true;
    } else {
      tEl.scrollTop = prevScrollTop;
      if (hadMoreMessages) {
        state.unseenReplies = true;
        els.newRepliesBtn.hidden = false;
      }
    }

    state.lastRenderedRoomId = room.id;
    state.lastMessageCount = room.messages.length;
  }

  function renderActiveRoom() {
    const room = getSelectedRoom();
    if (!room) return;

    els.roomTopic.textContent = room.topic;
    if (els.roomWorkspaceBadge) {
      const wsObj = state.workspaces.find((w) => w.id === room.workspaceId);
      if (wsObj) {
        els.roomWorkspaceBadge.textContent = wsObj.name;
        els.roomWorkspaceBadge.hidden = false;
      } else {
        els.roomWorkspaceBadge.textContent = 'Workspace unset';
        els.roomWorkspaceBadge.hidden = false;
      }
    }
    els.roomModeBadge.textContent = room.mode || 'decision';
    els.roomAccessBadge.textContent = room.accessMode === 'workspace' ? 'Workspace (RO prompt)' : 'Text-only';
    els.roomStatusBadge.textContent = room.running ? 'Running' : room.status === 'closed' ? 'Closed' : 'Open';
    els.roomStatusBadge.className = 'werk-badge';
    if (room.running) els.roomStatusBadge.classList.add('cr-badge-info');
    else if (room.status === 'open') els.roomStatusBadge.classList.add('cr-badge-good');
    else els.roomStatusBadge.classList.add('cr-badge-neutral');

    els.roomRoundInfo.textContent = `Round ${room.round} / ${room.maxRounds}${room.anonymous ? ' · Anonymous' : ''}`;

    // Seat pills with active spinner indicator
    const activeSet = new Set(room.activeSeats || []);
    els.roomSeatsRow.innerHTML = '';
    room.seats.forEach((s, idx) => {
      const pill = document.createElement('span');
      pill.className = 'cr-seat-pill';
      if (activeSet.has(s.id)) pill.classList.add('is-thinking');
      const dot = document.createElement('span');
      dot.className = `cr-seat-dot cr-dot-${idx % 6}`;
      const lbl = document.createElement('span');
      lbl.textContent = activeSet.has(s.id) ? `${s.label}…` : s.label;
      pill.append(dot, lbl);
      els.roomSeatsRow.appendChild(pill);
    });

    if (room.running) {
      els.runningBar.hidden = false;
      const activeNames = room.seats
        .filter((s) => activeSet.has(s.id))
        .map((s) => s.label)
        .join(', ');
      const prefix = room.autoRunning ? 'Auto-running' : 'Running';
      els.runningText.textContent = activeNames
        ? `${prefix} Round ${room.round}/${room.maxRounds} — waiting on ${activeNames}…`
        : `${prefix} Round ${room.round}/${room.maxRounds}…`;
    } else {
      els.runningBar.hidden = true;
    }

    // Decision Card
    els.wideDecisionHost.innerHTML = '';
    els.wideDecisionHost.appendChild(buildDecisionCardElement(room));

    // Transcript
    renderTranscript(room);

    // Controls state
    const isClosed = room.status === 'closed';
    const isRunning = Boolean(room.running);
    els.autoRunBtn.hidden = isRunning;
    els.runRoundBtn.hidden = isRunning;
    els.stopBtn.hidden = !isRunning;

    els.autoRunBtn.disabled = isClosed || isRunning || room.round >= room.maxRounds;
    els.runRoundBtn.disabled = isClosed || isRunning || room.round >= room.maxRounds;
    els.closeBtn.textContent = isClosed ? 'Reopen' : 'Close';
    els.closeBtn.disabled = isRunning;
    els.postBtn.disabled = false;
    if (els.postBtnLabel) {
      els.postBtnLabel.textContent = isRunning ? 'Send' : 'Post & Run';
    }
    if (els.postOnlyBtn) {
      els.postOnlyBtn.hidden = isRunning;
      els.postOnlyBtn.disabled = isRunning;
    }
  }

  function renderVisibility() {
    const hasRooms = state.rooms.length > 0;
    els.newRoomCard.hidden = !state.showNewForm;
    els.roomView.hidden = state.showNewForm || !hasRooms;
    els.emptyState.hidden = state.showNewForm || hasRooms;
  }

  function renderAll() {
    if (!state.selectedRoomId || !state.rooms.some((r) => r.id === state.selectedRoomId)) {
      state.selectedRoomId = state.rooms[0]?.id || null;
    }
    renderRoomLists();
    renderVisibility();
    if (!state.showNewForm && state.selectedRoomId) {
      renderActiveRoom();
    }
  }

  async function refreshState() {
    try {
      const res = await rpc('getState');
      state.rooms = Array.isArray(res.rooms) ? res.rooms : [];
      state.settings = res.settings || state.settings;
      state.workspaces = Array.isArray(res.workspaces) ? res.workspaces : [];
      state.defaultSeats = Array.isArray(res.defaultSeats) ? res.defaultSeats : [];
      state.presets = Array.isArray(res.presets) ? res.presets : [];
      state.maxSeats = Number(res.maxSeats || 6);
      renderAll();
    } catch (err) {
      showError(err?.message || String(err));
    }
  }

  // --- Event Listeners ---
  els.sidebarNewBtn.addEventListener('click', openNewRoomForm);
  els.emptyNewBtn.addEventListener('click', openNewRoomForm);
  els.closeNewBtn.addEventListener('click', closeNewRoomForm);
  els.cancelNewBtn.addEventListener('click', closeNewRoomForm);

  els.roomFilterInput.addEventListener('input', () => {
    state.roomFilter = els.roomFilterInput.value;
    renderRoomLists();
  });

  if (els.roomStatusFilter) {
    els.roomStatusFilter.addEventListener('click', (e) => {
      const tab = e.target.closest('.cr-status-tab');
      if (!tab) return;
      state.roomStatusFilter = tab.dataset.status || 'all';
      renderRoomLists();
    });
  }

  els.modeSelector.addEventListener('click', (e) => {
    const btn = e.target.closest('.cr-mode-btn');
    if (!btn) return;
    state.draftMode = btn.dataset.mode || 'decision';
    updateModeUI();
  });

  if (els.workspaceSelect) {
    els.workspaceSelect.addEventListener('change', () => {
      loadContextPreviewForWorkspace(els.workspaceSelect.value);
    });
  }

  els.accessSelector.addEventListener('click', (e) => {
    const btn = e.target.closest('.cr-access-btn');
    if (!btn) return;
    state.draftAccess = btn.dataset.access || 'text-only';
    updateAccessUI();
  });

  els.modelSearchInput.addEventListener('focus', renderModelDropdown);
  els.modelSearchInput.addEventListener('input', () => {
    state.ddActiveIdx = 0;
    renderModelDropdown();
  });
  els.modelSearchInput.addEventListener('blur', () => {
    setTimeout(closeModelDropdown, 150);
  });
  els.modelSearchInput.addEventListener('keydown', (e) => {
    if (els.modelDropdown.hidden) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        renderModelDropdown();
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (state.ddItems.length > 0) {
        state.ddActiveIdx = (state.ddActiveIdx + 1) % state.ddItems.length;
        renderModelDropdown();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (state.ddItems.length > 0) {
        state.ddActiveIdx = (state.ddActiveIdx - 1 + state.ddItems.length) % state.ddItems.length;
        renderModelDropdown();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = state.ddItems[state.ddActiveIdx];
      if (item && !item.selected && state.draftSeats.length < state.maxSeats) {
        addDraftSeat(item.modelId, item.custom ? labelFromId(item.modelId) : item.label);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeModelDropdown();
    }
  });

  els.newRoomForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('');
    const topic = els.topicInput.value.trim();
    if (!topic) return;
    const selectedWorkspaceId = els.workspaceSelect ? els.workspaceSelect.value : '';
    if (!selectedWorkspaceId) {
      showError('Please choose a workspace for this Council Room.');
      if (els.workspaceSelect) els.workspaceSelect.focus();
      return;
    }
    if (state.draftSeats.length === 0) {
      showError('Add at least one model seat.');
      return;
    }

    els.createSubmitBtn.disabled = true;
    try {
      const autoRun = els.autoRunInput.checked;
      const res = await rpc('createRoom', {
        topic,
        mode: state.draftMode,
        options: state.draftMode === 'decision' ? els.optionsInput.value : undefined,
        seats: state.draftSeats,
        accessMode: state.draftAccess,
        workspaceId: selectedWorkspaceId,
        sharedContext: els.contextPreviewInput.value,
        autoRun,
        startNow: autoRun,
        anonymous: els.anonymousInput.checked,
        maxRounds: Number(els.maxRoundsInput.value) || 3,
      });
      if (res && res.room) {
        state.rooms = [res.room, ...state.rooms.filter((r) => r.id !== res.room.id)];
        state.selectedRoomId = res.room.id;
      }
      state.showNewForm = false;
      renderAll();
    } catch (err) {
      showError(err?.message || String(err));
    } finally {
      els.createSubmitBtn.disabled = false;
    }
  });

  els.transcript.addEventListener('scroll', () => {
    const dist = els.transcript.scrollHeight - (els.transcript.scrollTop + els.transcript.clientHeight);
    if (dist < 40 && state.unseenReplies) {
      state.unseenReplies = false;
      els.newRepliesBtn.hidden = true;
    }
  });

  els.newRepliesBtn.addEventListener('click', () => {
    els.transcript.scrollTo({ top: els.transcript.scrollHeight, behavior: 'smooth' });
    state.unseenReplies = false;
    els.newRepliesBtn.hidden = true;
  });

  els.messageInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      els.postForm.requestSubmit();
    }
  });

  async function submitSteeringMessage(runAfter) {
    const room = getSelectedRoom();
    const text = els.messageInput.value.trim();
    if (!room || !text) return;
    showError('');
    els.postBtn.disabled = true;
    if (els.postOnlyBtn) els.postOnlyBtn.disabled = true;
    try {
      await rpc('postMessage', {
        roomId: room.id,
        message: text,
        sender: 'You',
        runAfter: Boolean(runAfter && !room.running),
      });
      els.messageInput.value = '';
    } catch (err) {
      showError(err?.message || String(err));
    } finally {
      els.postBtn.disabled = false;
      if (els.postOnlyBtn) els.postOnlyBtn.disabled = false;
    }
  }

  els.postForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitSteeringMessage(true);
  });

  if (els.postOnlyBtn) {
    els.postOnlyBtn.addEventListener('click', async () => {
      await submitSteeringMessage(false);
    });
  }

  els.autoRunBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    showError('');
    try {
      await rpc('runAuto', { roomId: room.id });
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  els.runRoundBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    showError('');
    try {
      await rpc('runRound', { roomId: room.id });
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  els.stopBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    try {
      await rpc('stopRoom', { roomId: room.id });
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  els.closeBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    showError('');
    try {
      if (room.status === 'closed') {
        await rpc('reopenRoom', { roomId: room.id });
      } else {
        await rpc('closeRoom', { roomId: room.id });
      }
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  els.deleteBtn.addEventListener('click', async () => {
    const room = getSelectedRoom();
    if (!room) return;
    showError('');
    try {
      await rpc('deleteRoom', { roomId: room.id });
    } catch (err) {
      showError(err?.message || String(err));
    }
  });

  // Live host events
  if (mod && typeof mod.onEvent === 'function') {
    mod.onEvent((event, data) => {
      if (event === 'room:updated' && data && data.room) {
        const idx = state.rooms.findIndex((r) => r.id === data.room.id);
        if (idx >= 0) state.rooms[idx] = data.room;
        else state.rooms.unshift(data.room);
        state.rooms.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        renderAll();
      } else if (event === 'room:deleted' && data && data.roomId) {
        state.rooms = state.rooms.filter((r) => r.id !== data.roomId);
        if (state.selectedRoomId === data.roomId) {
          state.selectedRoomId = state.rooms[0]?.id || null;
        }
        renderAll();
      }
    });
  }

  refreshState();
})();
