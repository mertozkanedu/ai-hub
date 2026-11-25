// tabs.js — the Tabs & Memory window (⌘⇧U). Asks the main process for RAM numbers every 2 s.
const rowsEl = document.getElementById('rows');
const summaryEl = document.getElementById('summary');
const SLEEP_CHOICES = [[0, 'Never'], [10, '10 min'], [30, '30 min'], [60, '1 hour'], [120, '2 hours']];

// Build the table once; later updates only change the text, so an open dropdown isn't reset.
function buildRows(tabs) {
  rowsEl.innerHTML = '';
  for (const t of tabs) {
    const tr = document.createElement('tr');
    tr.dataset.id = t.id;
    tr.innerHTML = `<td>${t.name}</td><td class="state"></td><td class="num"></td><td><select></select></td>
      <td><button title="Close this tab's page now to free its memory">Sleep now</button></td>`;
    const select = tr.querySelector('select');
    for (const [minutes, label] of SLEEP_CHOICES) select.add(new Option(label, minutes));
    select.onchange = () => window.hub.setTabSleep(t.id, Number(select.value));
    tr.querySelector('button').onclick = () => { window.hub.sleepTabNow(t.id); setTimeout(update, 300); };
    rowsEl.append(tr);
  }
}

async function update() {
  const info = await window.hub.tabsInfo();
  if (rowsEl.children.length !== info.tabs.length) buildRows(info.tabs);
  for (const t of info.tabs) {
    const tr = rowsEl.querySelector(`tr[data-id="${t.id}"]`);
    const state = tr.querySelector('.state');
    state.textContent = t.state;
    state.className = 'state ' + t.state;
    tr.querySelector('.num').textContent = t.state === 'active' || t.state === 'open'
      ? `${t.mb} MB${t.shared ? ' *' : ''}` : '–';
    const select = tr.querySelector('select');
    if (document.activeElement !== select) {
      // A value that isn't in the list (e.g. 0.2 in test mode) gets its own option.
      if (![...select.options].some((o) => Number(o.value) === t.sleepMinutes)) select.add(new Option(`${t.sleepMinutes} min`, t.sleepMinutes));
      select.value = String(t.sleepMinutes);
    }
    select.disabled = info.testMode;
    tr.querySelector('button').disabled = t.state !== 'open'; // only hidden, awake tabs can sleep
  }
  const tabsMb = info.tabs.reduce((sum, t) => sum + t.mb, 0);
  summaryEl.innerHTML =
    `AI Hub in total: <b>${info.totalMb} MB</b> (tabs ${tabsMb} MB, rest is the app, graphics and network)<br>` +
    (info.claudeAppMb !== null ? `Claude app (Code): <b>${info.claudeAppMb} MB</b><br>` : '') +
    (info.tabs.some((t) => t.shared) ? '* shares a process with a tab above; counted there<br>' : '') +
    (info.testMode ? 'Test mode: AIHUB_SLEEP_MIN overrides all sleep timers.' : '');
}

update();
setInterval(update, 2000);
