// Token Radar's dashboard. It reads window.RADAR (written beside dashboard/ by main.ts), renders the
// ranked board, the market-reference tab, a per-protocol detail drawer with the model's own inputs and
// the protocol's farm plan. No network: every byte it shows is in data.js.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) return;

  var state = { tab: 'radar', q: '', category: 'all', chain: 'all', wl: false, sort: 'implied', dir: -1, slug: null };

  var rowsEl = document.getElementById('rows');
  var boardEl = document.getElementById('board');
  var emptyEl = document.getElementById('empty');
  var countEl = document.getElementById('count');
  var drawer = document.getElementById('drawer');
  var backdrop = document.getElementById('backdrop');
  var drawerBody = document.getElementById('drawerbody');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    var a = Math.abs(n);
    if (a >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function age(days) {
    if (days === null || days === undefined) return '—';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    if (days >= 60) return Math.round(days / 30) + 'mo';
    return Math.round(days) + 'd';
  }
  function mult(x) { return (x === null || x === undefined ? '—' : x.toFixed(2) + '×'); }
  function cls(x) { return x === null || x === undefined ? 'muted' : x > 0 ? 'pos' : x < 0 ? 'neg' : 'muted'; }

  function median(values) {
    if (!values.length) return 0;
    var s = values.slice().sort(function (a, b) { return a - b; });
    var m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  // ---- KPI strip -------------------------------------------------------
  function renderKpis() {
    var top = D.rows[0];
    var med = median(D.rows.map(function (r) { return r.implied_value_usd; }));
    var items = [
      { k: 'Protocols scanned', v: String(D.protocols_scanned), s: 'DefiLlama, ' + D.as_of },
      { k: 'Launch candidates', v: String(D.board_size), s: D.watchlist_size + ' watchlist · ' + D.early_size + ' early' },
      { k: 'Top implied FDV', v: usd(top.implied_value_usd), s: top.name },
      { k: 'Median implied FDV', v: usd(med), s: 'peer-median model' }
    ];
    document.getElementById('kpis').innerHTML = items.map(function (x) {
      return '<div class="kpi"><div class="kpi-k">' + esc(x.k) + '</div><div class="kpi-v">' + esc(x.v) + '</div><div class="kpi-s">' + esc(x.s) + '</div></div>';
    }).join('');
    document.getElementById('meta-date').textContent = D.as_of;
    document.getElementById('meta-model').textContent = D.model_version;
    document.getElementById('foot-source').textContent = 'Source: ' + D.source + '. Snapshot ' + D.as_of + '.';
  }

  // ---- filters ---------------------------------------------------------
  function fillFilters() {
    var cats = {};
    var chains = {};
    D.rows.forEach(function (r) {
      var c = r.category || 'Uncategorised';
      cats[c] = (cats[c] || 0) + 1;
      r.chains.forEach(function (ch) { chains[ch] = (chains[ch] || 0) + 1; });
    });
    var catNames = Object.keys(cats).sort(function (a, b) { return cats[b] - cats[a] || a.localeCompare(b); });
    var catSel = document.getElementById('category');
    catSel.innerHTML = '<option value="all">All categories (' + D.rows.length + ')</option>' +
      catNames.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + ' (' + cats[c] + ')</option>'; }).join('');
    var chainNames = Object.keys(chains).sort(function (a, b) { return chains[b] - chains[a] || a.localeCompare(b); }).slice(0, 18);
    var chainSel = document.getElementById('chain');
    chainSel.innerHTML = '<option value="all">All chains</option>' +
      chainNames.map(function (c) { return '<option value="' + esc(c) + '">' + esc(c) + ' (' + chains[c] + ')</option>'; }).join('');
  }

  // ---- peer table ------------------------------------------------------
  function renderPeers() {
    var list = D.peers.filter(function (p) { return p.n > 0; }).slice(0, 6);
    document.getElementById('peers').innerHTML = list.map(function (p) {
      return '<tr><td>' + esc(p.category) + '</td><td>' + p.n + '</td><td>' + p.used.toFixed(2) + '×</td></tr>';
    }).join('');
  }

  function renderSide() {
    var funnel = [
      ['Scanned by DefiLlama', D.protocols_scanned],
      ['Record no token', D.pretoken_count],
      ['Launch candidates', D.board_size],
      ['On the house watchlist', D.watchlist_size]
    ];
    document.getElementById('funnel').innerHTML = funnel.map(function (x) {
      var w = Math.max(2, (x[1] / D.protocols_scanned) * 100);
      return '<li><span>' + esc(x[0]) + '</span><b>' + x[1] + '</b><div class="meter"><i style="width:' + w.toFixed(1) + '%"></i></div></li>';
    }).join('');
  }

  // ---- table -----------------------------------------------------------
  var RADAR_COLS = ['#', 'Protocol', 'TVL', '7d', 'Age', 'Peer ×', 'Implied FDV'];
  var LIVE_COLS = ['#', 'Protocol', 'TVL', '7d', 'Market cap', 'FDV / TVL', 'Status'];

  function renderHead() {
    var cols = state.tab === 'radar' ? RADAR_COLS : LIVE_COLS;
    var keys = state.tab === 'radar' ? ['rank', 'name', 'tvl', 'change', 'age', 'peer', 'implied'] : ['rank', 'name', 'tvl', 'change', 'mcap', 'ratio', ''];
    boardEl.querySelector('thead').innerHTML = '<tr>' + cols.map(function (c, i) {
      var k = keys[i];
      var sorted = state.sort === k ? ' class="is-sorted"' : '';
      var inner = k ? '<button data-sort="' + k + '">' + esc(c) + (state.sort === k ? (state.dir < 0 ? ' ↓' : ' ↑') : '') + '</button>' : esc(c);
      return '<th class="' + (i === 0 ? 'c-rank' : i === 1 ? 'c-proto' : i === 6 ? 'c-implied' : 'c-num') + '"' + sorted + '>' + inner + '</th>';
    }).join('') + '</tr>';
    boardEl.classList.toggle('is-live', state.tab === 'live');
  }

  function matches(r) {
    if (state.wl && !r.on_watchlist) return false;
    if (state.category !== 'all' && (r.category || 'Uncategorised') !== state.category) return false;
    if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
    if (state.q) {
      var q = state.q.toLowerCase();
      var hay = (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }

  function sortRows(list) {
    var s = state.sort;
    var d = state.dir;
    return list.slice().sort(function (a, b) {
      var x, y;
      if (s === 'rank') { x = a.rank; y = b.rank; }
      else if (s === 'name') { return d * a.name.localeCompare(b.name); }
      else if (s === 'tvl') { x = a.tvl_usd; y = b.tvl_usd; }
      else if (s === 'change') { x = a.change_7d === null ? -999 : a.change_7d; y = b.change_7d === null ? -999 : b.change_7d; }
      else if (s === 'age') { x = a.age_days === null ? -1 : a.age_days; y = b.age_days === null ? -1 : b.age_days; }
      else if (s === 'peer') { x = a.model.peer_multiple; y = b.model.peer_multiple; }
      else { x = a.implied_value_usd; y = b.implied_value_usd; }
      return d * (x - y);
    });
  }

  function renderRadar() {
    var list = D.rows.filter(matches);
    list = sortRows(list);
    var max = D.rows[0].implied_value_usd;
    rowsEl.innerHTML = list.map(function (r) {
      var w = Math.max(2, Math.min(100, (r.implied_value_usd / max) * 100));
      var top = r.rank <= 3 ? ' top' + r.rank : '';
      var tag = r.on_watchlist ? 'watchlist' : 'early';
      var chains = r.chains.slice(0, 2).join(' · ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '');
      return '<tr tabindex="0" data-slug="' + esc(r.slug) + '" class="' + top.trim() + '">' +
        '<td><span class="ranknum">' + String(r.rank).padStart(2, '0') + '</span></td>' +
        '<td><div class="pname">' + esc(r.name) + '</div><div class="psub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(chains) + ' · ' + tag + '</div></td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + cls(r.change_7d) + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num muted">' + age(r.age_days) + '</td>' +
        '<td class="num">' + mult(r.model.peer_multiple) + '</td>' +
        '<td class="implied"><div class="v">' + usd(r.implied_value_usd) + '</div><div class="cellbar"><i style="width:' + w.toFixed(1) + '%"></i></div></td>' +
        '</tr>';
    }).join('');
    emptyEl.hidden = list.length > 0;
    countEl.textContent = 'Showing ' + list.length + ' of ' + D.rows.length + ' · ' + D.watchlist_size + ' watchlist · ' + D.early_size + ' early';
  }

  function renderLive() {
    var list = D.live.filter(matches);
    if (state.sort === 'implied' || state.sort === 'peer' || state.sort === 'age') state.sort = 'mcap';
    if (state.sort === 'mcap') list.sort(function (a, b) { return state.dir * ((a.mcap_usd || 0) - (b.mcap_usd || 0)); });
    else if (state.sort === 'ratio') list.sort(function (a, b) { return state.dir * ((a.ratio || 0) - (b.ratio || 0)); });
    else if (state.sort === 'tvl') list.sort(function (a, b) { return state.dir * (a.tvl_usd - b.tvl_usd); });
    else if (state.sort === 'change') list.sort(function (a, b) { return state.dir * ((a.change_7d || -999) - (b.change_7d || -999)); });
    else if (state.sort === 'name') list.sort(function (a, b) { return state.dir * a.name.localeCompare(b.name); });
    rowsEl.innerHTML = list.map(function (r, i) {
      return '<tr tabindex="0" data-live="' + esc(r.slug) + '">' +
        '<td><span class="ranknum">' + String(i + 1).padStart(2, '0') + '</span></td>' +
        '<td><div class="pname">' + esc(r.name) + '</div><div class="psub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.slice(0, 2).join(' · ')) + '</div></td>' +
        '<td class="num">' + usd(r.tvl_usd) + '</td>' +
        '<td class="num ' + cls(r.change_7d) + '">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + usd(r.mcap_usd) + '</td>' +
        '<td class="num">' + (r.ratio === null ? '—' : r.ratio.toFixed(2) + '×') + '</td>' +
        '<td class="num muted">trades</td>' +
        '</tr>';
    }).join('');
    emptyEl.hidden = list.length > 0;
    countEl.textContent = 'Showing ' + list.length + ' live-token protocols · market reference only, never mixed into the ranked board';
  }

  function render() {
    document.getElementById('livnote').hidden = state.tab !== 'live';
    renderHead();
    if (state.tab === 'radar') renderRadar(); else renderLive();
    renderKpis();
  }

  // ---- drawer ----------------------------------------------------------
  function rowBySlug(slug) {
    for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === slug) return D.rows[i];
    return null;
  }

  function why(r) {
    var p = r.model.peer_multiple;
    var rankLine = 'Ranks <b>#' + r.rank + '</b> of ' + D.board_size + ' on implied FDV. ';
    var tvlLine = '<b>' + usd(r.tvl_usd) + '</b> of TVL at the <b>' + mult(p) + '</b> that live ' + esc(r.category || 'peers') + ' trade at.';
    var g = r.change_7d;
    var growthLine = g === null ? ' Seven-day change is unreported, so growth counts as zero (×' + r.model.growth_multiplier.toFixed(2) + ').' :
      ' Seven-day TVL change of <b>' + pct(g) + '</b> (×' + r.model.growth_multiplier.toFixed(2) + ').';
    var ageLine = r.age_days === null ? ' No listing date, so maturity uses the unknown-age factor (×' + r.model.maturity_multiplier.toFixed(2) + ').' :
      ' <b>' + age(r.age_days) + '</b> on DefiLlama without a token (×' + r.model.maturity_multiplier.toFixed(2) + ').';
    var pp = peerOf(r.category);
    var bandLine = pp.n >= 4
      ? ' The category\u2019s middle half trades between ' + mult(pp.p25) + ' and ' + mult(pp.p75) + ', which puts the peer band at <b>' + usd(r.band_low_usd) + ' \u2013 ' + usd(r.band_high_usd) + '</b>.'
      : ' Only ' + pp.n + ' live peer' + (pp.n === 1 ? '' : 's') + ' in this category, so the band is ' + usd(r.band_low_usd) + ' \u2013 ' + usd(r.band_high_usd) + ' around the shrunk estimate.';
    return rankLine + tvlLine + growthLine + ageLine + bandLine;
  }

  function peerOf(cat) {
    for (var i = 0; i < D.peers.length; i++) if (D.peers[i].category === cat) return D.peers[i];
    return { category: cat, n: 0, median: D.peer_global_median, p25: D.peer_global_median, p75: D.peer_global_median, used: D.peer_global_median };
  }

  function openDrawer(slug) {
    var r = rowBySlug(slug);
    if (!r) return;
    state.slug = slug;
    var peer = peerOf(r.category || 'Uncategorised');
    var tag = r.on_watchlist ? '<span class="dtag wl">house watchlist</span>' : '<span class="dtag early">early radar · below the floor</span>';
    var plan = r.farm_plan.map(function (s, i) {
      return '<li><span class="n">' + (i + 1) + '</span><div><div>' + esc(s.text) + '</div>' +
        '<div class="meta"><span><b>Cost</b> ' + esc(s.cost) + '</span><span><b>Time</b> ' + esc(s.time) + '</span></div></div></li>';
    }).join('');
    drawerBody.innerHTML =
      '<div class="drank">RANK ' + String(r.rank).padStart(2, '0') + ' / ' + D.board_size + ' · ' + esc(r.token_status.toUpperCase()) + '</div>' +
      '<h2 class="dname" id="dname">' + esc(r.name) + '</h2>' +
      '<div class="dtags"><span class="dtag">' + esc(r.category || 'Uncategorised') + '</span>' +
      r.chains.slice(0, 3).map(function (c) { return '<span class="dtag">' + esc(c) + '</span>'; }).join('') + tag + '</div>' +
      '<div class="dvalue"><div class="dlabel">implied fully diluted value</div><div class="dnum">' + usd(r.implied_value_usd) + '</div>' +
      '<div class="dband">peer band ' + usd(r.band_low_usd) + ' – ' + usd(r.band_high_usd) + '</div></div>' +
      '<div class="eq">' +
        '<div class="eqcell"><div class="eqk">TVL</div><div class="eqv">' + usd(r.tvl_usd) + '</div><div class="eqs">snapshot figure</div></div>' +
        '<div class="eqcell"><div class="eqk">Peer multiple</div><div class="eqv">' + mult(r.model.peer_multiple) + '</div><div class="eqs">' + (peer.n === 0 ? 'all-market median' : peer.n + ' live peers') + '</div></div>' +
        '<div class="eqcell"><div class="eqk">Growth</div><div class="eqv">×' + r.model.growth_multiplier.toFixed(2) + '</div><div class="eqs">7d ' + pct(r.change_7d) + '</div></div>' +
        '<div class="eqcell"><div class="eqk">Maturity</div><div class="eqv">×' + r.model.maturity_multiplier.toFixed(2) + '</div><div class="eqs">' + (r.age_days === null ? 'no listing date' : age(r.age_days) + ' no token') + '</div></div>' +
      '</div>' +
      '<p class="why">' + why(r) + '</p>' +
      '<div class="planhead"><h3>Farm plan</h3><span>6 steps · ' + (r.chains[0] || 'its chain') + '</span></div>' +
      '<ol class="plan">' + plan + '</ol>' +
      '<div class="notice">' + esc(r.name) + ' records no token in the sealed snapshot; never read that as proof it has none. The implied value is this radar\u2019s own claim, not a forecast or an offer to trade.</div>';
    drawer.hidden = false;
    backdrop.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeDrawer() {
    state.slug = null;
    drawer.hidden = true;
    backdrop.hidden = true;
    document.body.style.overflow = '';
  }

  // ---- hash ------------------------------------------------------------
  function readHash() {
    var raw = window.location.hash.replace(/^#/, '');
    if (!raw) return;
    var p = new URLSearchParams(raw);
    if (p.get('q')) state.q = p.get('q');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('chain')) state.chain = p.get('chain');
    if (p.get('sort')) state.sort = p.get('sort');
    if (p.get('dir') === '1') state.dir = 1; else if (p.get('dir') === '-1') state.dir = -1;
    if (p.get('wl') === '1') state.wl = true;
    if (p.get('tab') === 'live') state.tab = 'live';
    if (p.get('p')) state.slug = p.get('p');
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.chain !== 'all') p.set('chain', state.chain);
    if (state.sort !== 'implied') p.set('sort', state.sort);
    if (state.dir !== -1) p.set('dir', '1');
    if (state.wl) p.set('wl', '1');
    if (state.tab === 'live') p.set('tab', 'live');
    if (state.slug) p.set('p', state.slug);
    try { history.replaceState(null, '', '#' + p.toString()); } catch (e) { /* file:// */ }
  }

  // ---- events ----------------------------------------------------------
  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; writeHash(); render(); });
  document.getElementById('category').addEventListener('change', function (e) { state.category = e.target.value; writeHash(); render(); });
  document.getElementById('chain').addEventListener('change', function (e) { state.chain = e.target.value; writeHash(); render(); });
  document.getElementById('wl').addEventListener('change', function (e) { state.wl = e.target.checked; writeHash(); render(); });
  document.getElementById('reset').addEventListener('click', function () {
    state.q = ''; state.category = 'all'; state.chain = 'all'; state.wl = false;
    document.getElementById('q').value = ''; document.getElementById('category').value = 'all';
    document.getElementById('chain').value = 'all'; document.getElementById('wl').checked = false;
    writeHash(); render();
  });

  boardEl.querySelector('thead').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-sort]');
    if (!b) return;
    var k = b.getAttribute('data-sort');
    if (state.sort === k) state.dir = -state.dir;
    else { state.sort = k; state.dir = k === 'name' ? 1 : -1; }
    writeHash(); render();
  });

  rowsEl.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) openDrawer(tr.getAttribute('data-slug'));
  });
  rowsEl.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    var tr = e.target.closest('tr[data-slug]');
    if (tr) { e.preventDefault(); openDrawer(tr.getAttribute('data-slug')); }
  });

  document.getElementById('tab-radar').addEventListener('click', function () { state.tab = 'radar'; state.sort = 'implied'; state.dir = -1; writeHash(); render(); });
  document.getElementById('tab-live').addEventListener('click', function () { state.tab = 'live'; state.sort = 'mcap'; state.dir = -1; writeHash(); render(); });

  document.getElementById('close').addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeDrawer(); });

  // ---- boot ------------------------------------------------------------
  readHash();
  fillFilters();
  renderPeers();
  renderSide();
  if (state.q) document.getElementById('q').value = state.q;
  if (state.category !== 'all') document.getElementById('category').value = state.category;
  if (state.chain !== 'all') document.getElementById('chain').value = state.chain;
  document.getElementById('wl').checked = state.wl;
  document.getElementById('tab-radar').classList.toggle('is-on', state.tab === 'radar');
  document.getElementById('tab-live').classList.toggle('is-on', state.tab === 'live');
  document.getElementById('tab-radar').setAttribute('aria-selected', state.tab === 'radar' ? 'true' : 'false');
  document.getElementById('tab-live').setAttribute('aria-selected', state.tab === 'live' ? 'true' : 'false');
  render();
  if (state.slug) openDrawer(state.slug);
})();
