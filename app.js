import { firebaseConfig } from './config.js';
import { PLACES, SEED } from './seed.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const loadPref = (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const savePref = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

// 받침에 맞춰 을/를
const eul = (w) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return w + (c >= 0 && c <= 11171 && c % 28 ? '을' : '를'); };
const TAPE =[['full', '넉넉'], ['low', '조금'], ['out', '없음']];
const LONG = { full: '넉넉', low: '조금 남음', out: '없음' };
const ONEOFF_PLACE = '한 번만';

const ICON = {
  plus: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
  check: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  google: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M20 12.2h-8M20 12.2a8 8 0 1 1-2.3-5.6"/></svg>',
  shelf: '<svg width="72" height="56" viewBox="0 0 72 56" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 20h60M6 46h60M10 46V8M62 46V8"/><path d="M18 20v-8h10v8M34 20V6h8v14M48 46V32h8v14M20 46v-10h12v10" stroke-dasharray="3 4"/></svg>',
  basket: '<svg width="72" height="56" viewBox="0 0 72 56" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 22h52l-6 26H16z"/><path d="M24 22l8-14M48 22l-8-14"/><path d="M28 32l5 5 10-10"/></svg>',
};

let store = null;
let items = [];
let view = loadPref('home-stock-view', 'stock');
let place = loadPref('home-stock-place', 'all');
let addingIn = null;     // 물건 더하기 입력칸이 열린 위치
let editingId = null;
let confirmDelete = false;
let toastTimer = 0;

/* ---------- 저장소: 미리보기(이 기기) ---------- */
function localStore() {
  const KEY = 'home-stock-local-v1';
  let data = [];
  try { data = JSON.parse(localStorage.getItem(KEY)) || []; } catch {}
  let cb = () => {};
  const id = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);
  const emit = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {} cb(data.map((x) => ({ ...x }))); };
  return {
    mode: 'local',
    subscribe(f) { cb = f; f(data.map((x) => ({ ...x }))); },
    add(it) { data.push({ id: id(), ...it }); emit(); },
    addMany(list) { list.forEach((it) => data.push({ id: id(), ...it })); emit(); },
    update(i, p) { const x = data.find((d) => d.id === i); if (x) { Object.assign(x, p); emit(); } },
    remove(i) { data = data.filter((d) => d.id !== i); emit(); },
    restore(it) { data.push({ ...it }); emit(); },
  };
}

/* ---------- 저장소: Firebase (두 사람이 같이) ---------- */
async function firebaseStore() {
  const B = 'https://www.gstatic.com/firebasejs/10.12.2/';
  const [{ initializeApp }, A, F] = await Promise.all([
    import(B + 'firebase-app.js'), import(B + 'firebase-auth.js'), import(B + 'firebase-firestore.js'),
  ]);
  const app = initializeApp(firebaseConfig);
  const auth = A.getAuth(app);
  let db;
  try { db = F.initializeFirestore(app, { localCache: F.persistentLocalCache() }); } catch { db = F.getFirestore(app); }
  const col = F.collection(db, 'items');
  const stamp = () => ({ updatedAt: F.serverTimestamp() });
  const fail = (e) => { console.error(e); toast('저장이 안 됐어요. 잠시 뒤 다시 눌러 주세요.'); };
  let unsub = null;

  A.getRedirectResult(auth).catch((e) => console.warn(e));

  return {
    mode: 'firebase',
    onUser(f) { A.onAuthStateChanged(auth, f); },
    async signIn() {
      const p = new A.GoogleAuthProvider();
      p.setCustomParameters({ prompt: 'select_account' });
      try { await A.signInWithPopup(auth, p); }
      catch (e) {
        if (['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment', 'auth/cancelled-popup-request'].includes(e.code)) {
          await A.signInWithRedirect(auth, p);
        } else if (e.code !== 'auth/popup-closed-by-user') { throw e; }
      }
    },
    signOut() { if (unsub) unsub(); unsub = null; return A.signOut(auth); },
    subscribe(f, onDenied) {
      if (unsub) unsub();
      unsub = F.onSnapshot(col, (snap) => f(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
        (e) => { if (e.code === 'permission-denied') onDenied(); else { console.error(e); toast('불러오지 못했어요. 인터넷 연결을 봐 주세요.'); } });
    },
    add(it) { F.addDoc(col, { ...it, ...stamp() }).catch(fail); },
    addMany(list) { const b = F.writeBatch(db); list.forEach((it) => b.set(F.doc(col), { ...it, ...stamp() })); b.commit().catch(fail); },
    update(i, p) { F.updateDoc(F.doc(col, i), { ...p, ...stamp() }).catch(fail); },
    remove(i) { F.deleteDoc(F.doc(col, i)).catch(fail); },
    restore(it) { const { id, updatedAt, ...rest } = it; F.setDoc(F.doc(col, id), { ...rest, ...stamp() }).catch(fail); },
  };
}

/* ---------- 도우미 ---------- */
const placesInUse = () => {
  const extra = [...new Set(items.filter((i) => !i.oneOff && !PLACES.includes(i.place)).map((i) => i.place))];
  return [...PLACES, ...extra];
};
const byName = (a, b) => a.name.localeCompare(b.name, 'ko');
const stockItems = () => items.filter((i) => !i.oneOff);
const shopItems = () => {
  const rank = { out: 0, low: 1 };
  const inv = stockItems().filter((i) => i.status !== 'full')
    .sort((a, b) => rank[a.status] - rank[b.status] || placesInUse().indexOf(a.place) - placesInUse().indexOf(b.place) || byName(a, b));
  const once = items.filter((i) => i.oneOff).sort(byName);
  return [...inv, ...once];
};

/* ---------- 그리기 ---------- */
function render() {
  const shop = shopItems();
  const outN = shop.filter((i) => !i.oneOff && i.status === 'out').length;
  $('#summary').innerHTML = !stockItems().length && !shop.length ? '떨어지기 전에 알고, 장 볼 때 바로 보는 곳'
    : shop.length ? `장 볼 것 <b>${shop.length}개</b>${outN ? ` · 다 떨어진 것 ${outN}개` : ''}` : '지금은 살 게 없어요';
  const n = $('#shopN'); n.hidden = !shop.length; n.textContent = shop.length;
  document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-current', t.dataset.v === view ? 'page' : 'false'));
  $('#main').innerHTML = view === 'shop' ? renderShop(shop) : renderStock();
  const f = $('#main [data-autofocus]'); if (f) f.focus();
}

function renderStock() {
  const stock = stockItems();
  if (!stock.length) {
    return `<section class="empty">${ICON.shelf}
      <p><b>곳간이 아직 비어 있어요.</b></p>
      <p class="hint">흔한 살림 25가지로 시작하고, 우리 집에 없는 건 지우면 돼요.</p>
      <button class="btn" data-act="seed">기본 목록 넣기</button>
      <p class="note">직접 하나씩 넣고 싶으면 <button data-act="seed-empty">빈 곳간으로 시작</button></p></section>`;
  }
  const ps = placesInUse();
  if (place !== 'all' && !ps.includes(place)) place = 'all';
  const chips = `<div class="places" role="toolbar" aria-label="위치">
    ${['all', ...ps].map((p) => `<button class="chip" data-act="place" data-p="${esc(p)}" aria-pressed="${p === place}">${p === 'all' ? '전체' : esc(p)}</button>`).join('')}</div>`;
  const shown = place === 'all' ? ps : [place];
  return chips + shown.map((p) => {
    const list = stock.filter((i) => i.place === p).sort(byName);
    const low = list.filter((i) => i.status !== 'full').length;
    return `<section class="group"><h2>${esc(p)}${low ? `<small>장 볼 것 ${low}</small>` : ''}</h2>
      <ul class="rows">${list.map(rowHtml).join('')}</ul>
      ${addingIn === p
        ? `<form class="addform" data-form="add" data-p="${esc(p)}"><input class="input" name="name" maxlength="40" placeholder="${esc(p)}에 둘 물건 이름" autocomplete="off" data-autofocus aria-label="물건 이름"><button class="btn">더하기</button></form>`
        : `<button class="add" data-act="adding" data-p="${esc(p)}">${ICON.plus} ${esc(p)}에 물건 더하기</button>`}
    </section>`;
  }).join('');
}

function rowHtml(i) {
  return `<li class="row" data-s="${i.status}">
    <button class="name" data-act="edit" data-id="${i.id}" aria-label="${esc(i.name)} 고치기">${esc(i.name)}</button>
    <span class="tapes" role="group" aria-label="${esc(i.name)} 상태">
      ${TAPE.map(([s, t]) => `<button class="tape" data-act="status" data-id="${i.id}" data-s="${s}" aria-pressed="${i.status === s}">${t}</button>`).join('')}
    </span></li>`;
}

function renderShop(shop) {
  const form = `<form class="addform" data-form="once"><input class="input" name="name" maxlength="40" placeholder="한 번만 살 것 적기 (예: 생일 초)" autocomplete="off" aria-label="한 번만 살 것"><button class="btn">적기</button></form>`;
  if (!shop.length) {
    return `<section class="paper"><h2>장 볼 것</h2>${form}
      <div class="empty">${ICON.basket}<p><b>지금은 살 게 없어요.</b></p>
      <p class="hint">곳간에서 '조금'이나 '없음'을 누르면 여기 적혀요.</p></div></section>`;
  }
  return `<section class="paper"><h2>장 볼 것</h2>${form}
    <ul class="shop">${shop.map((i) => `<li data-id="${i.id}"><div class="what"><b>${esc(i.name)}</b>
      <span class="${i.status === 'out' && !i.oneOff ? 'out' : ''}">${i.oneOff ? '한 번만' : `${esc(i.place)} · ${LONG[i.status]}`}</span></div>
      <button class="got" data-act="got" data-id="${i.id}">${ICON.check} 샀음</button></li>`).join('')}</ul></section>`;
}

/* ---------- 고치기 시트 ---------- */
function openEdit(id) {
  const it = items.find((i) => i.id === id); if (!it) return;
  editingId = id; confirmDelete = false;
  const sc = $('#scrim');
  sc.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheetT">
    <h2 id="sheetT">물건 고치기</h2>
    <form data-form="edit">
      <label class="field"><span class="label">이름</span><input class="input" name="name" maxlength="40" value="${esc(it.name)}" autocomplete="off" style="width:100%"></label>
      <div class="field"><span class="label">어디에 두나요</span><div class="placepick">
        ${placesInUse().map((p) => `<button type="button" class="chip" data-act="pickplace" data-p="${esc(p)}" aria-pressed="${p === it.place}">${esc(p)}</button>`).join('')}
      </div></div>
      <div class="actions"><button type="button" class="btn ghost" data-act="close">닫기</button><button class="btn">저장</button></div>
      <div class="actions"><button type="button" class="btn danger" data-act="delete">이 물건 지우기</button></div>
    </form></div>`;
  sc.hidden = false;
  sc.querySelector('input').focus();
}
function closeEdit() { editingId = null; $('#scrim').hidden = true; $('#scrim').innerHTML = ''; }

/* ---------- 알림 띠 ---------- */
function toast(msg, undo) {
  const t = $('#toast');
  t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button data-act="undo">되돌리기</button>' : ''}`;
  t._undo = undo || null;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.classList.remove('show'); t._undo = null; }, undo ? 5000 : 3000);
}

/* ---------- 누르기 ---------- */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (e.target === $('#scrim')) { closeEdit(); return; }
  if (!b) return;
  const { act, id } = b.dataset;
  const it = id && items.find((i) => i.id === id);
  switch (act) {
    case 'view': view = b.dataset.v; savePref('home-stock-view', view); addingIn = null; render(); window.scrollTo(0, 0); break;
    case 'place': place = b.dataset.p; savePref('home-stock-place', place); addingIn = null; render(); break;
    case 'status': {
      if (!it || it.status === b.dataset.s) break;
      store.update(id, { status: b.dataset.s });
      requestAnimationFrame(() => document.querySelector(`.tape[data-id="${id}"][data-s="${b.dataset.s}"]`)?.classList.add('stick'));
      break;
    }
    case 'adding': addingIn = b.dataset.p; render(); break;
    case 'edit': openEdit(id); break;
    case 'close': closeEdit(); break;
    case 'pickplace': b.parentElement.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', c === b)); break;
    case 'delete': {
      if (!confirmDelete) { confirmDelete = true; b.textContent = '한 번 더 누르면 지워져요'; break; }
      const gone = items.find((i) => i.id === editingId);
      store.remove(editingId); closeEdit();
      if (gone) toast(`${eul(gone.name)} 지웠어요`, () => store.restore(gone));
      break;
    }
    case 'got': {
      if (!it) break;
      const before = { ...it };
      b.closest('li').classList.add('done');
      setTimeout(() => {
        if (it.oneOff) { store.remove(id); toast(`${it.name} 샀어요`, () => store.restore(before)); }
        else { store.update(id, { status: 'full' }); toast(`${it.name} 넉넉으로 돌려놨어요`, () => store.update(id, { status: before.status })); }
      }, 200);
      break;
    }
    case 'undo': { const t = $('#toast'); if (t._undo) t._undo(); t.classList.remove('show'); t._undo = null; break; }
    case 'seed': {
      const list = Object.entries(SEED).flatMap(([p, names]) => names.map((name) => ({ name, place: p, status: 'full', oneOff: false })));
      store.addMany(list); break;
    }
    case 'seed-empty': addingIn = PLACES[0]; renderStartEmpty(); break;
    case 'signin': signIn(b); break;
    case 'signout': store.signOut(); break;
  }
});

// 빈 곳간으로 시작: 첫 위치에 바로 입력칸을 연다
function renderStartEmpty() {
  const ps = PLACES;
  $('#main').innerHTML = `<section class="group"><h2>${esc(ps[0])}</h2>
    <form class="addform" data-form="add" data-p="${esc(ps[0])}"><input class="input" name="name" maxlength="40" placeholder="${esc(ps[0])}에 둘 물건 이름" autocomplete="off" aria-label="물건 이름"><button class="btn">더하기</button></form></section>`;
  $('#main input').focus();
}

document.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-form]'); if (!f) return;
  e.preventDefault();
  const name = (f.elements.name?.value || '').trim().slice(0, 40);
  if (f.dataset.form === 'add') {
    if (!name) { addingIn = null; render(); return; }
    store.add({ name, place: f.dataset.p, status: 'full', oneOff: false });
    addingIn = f.dataset.p;
  } else if (f.dataset.form === 'once') {
    if (!name) return;
    store.add({ name, place: ONEOFF_PLACE, status: 'out', oneOff: true });
  } else if (f.dataset.form === 'edit') {
    const p = f.querySelector('.chip[aria-pressed="true"]')?.dataset.p;
    if (name && editingId) store.update(editingId, { name, ...(p ? { place: p } : {}) });
    closeEdit();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#scrim').hidden) closeEdit();
    else if (addingIn) { addingIn = null; render(); }
  }
});

/* ---------- 들어가기 ---------- */
function gate(html) { $('#tabs').hidden = true; $('#summary').textContent = ''; $('#main').innerHTML = `<section class="gate">${html}</section>`; }

async function signIn(btn) {
  btn.disabled = true;
  try { await store.signIn(); }
  catch (e) { console.error(e); toast('로그인이 안 됐어요. 다시 한 번 눌러 주세요.'); }
  finally { btn.disabled = false; }
}

function start() {
  $('#tabs').hidden = false;
  store.subscribe((list) => { items = list; if (editingId && !items.some((i) => i.id === editingId)) closeEdit(); render(); },
    () => gate(`<p><b>이 계정은 들어올 수 없어요.</b><br>우리 집 두 사람의 구글 계정으로만 열려요.</p>
      <button class="btn ghost" data-act="signout">다른 계정으로 들어가기</button>`));
}

(async () => {
  if (!firebaseConfig.apiKey) {
    store = localStore();
    $('#modeNote').textContent = '미리보기 · 이 기기에만 저장돼요';
    start();
    return;
  }
  $('#main').innerHTML = '<p class="meta">곳간 문 여는 중…</p>';
  try { store = await firebaseStore(); }
  catch (e) { console.error(e); gate('<p><b>곳간을 열지 못했어요.</b><br>인터넷 연결을 보고 다시 열어 주세요.</p>'); return; }
  store.onUser((user) => {
    if (!user) {
      gate(`<p>우리 집 두 사람만 들어올 수 있어요.<br>구글 계정으로 한 번만 들어오면 그다음부턴 바로 열려요.</p>
        <button class="btn" data-act="signin">${ICON.google} 구글 계정으로 들어가기</button>`);
      $('#modeNote').textContent = '';
      return;
    }
    $('#modeNote').innerHTML = `${esc(user.displayName || user.email || '')}`;
    start();
  });
})();
