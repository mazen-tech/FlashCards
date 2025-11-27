// Models
export interface Card {
  id: number;
  front: string;
  back: string;
  tag?: string;
}

export interface Deck {
  deckTitle: string;
  cards: Card[];
  session: { shuffle: boolean; showTimer: boolean };
}

type Rating = 'known' | 'unknown';

export interface CardResult {
  cardId: number;
  rating?: Rating;            // set only once
  timeMs: number;             // accumulated time spent on this card
}

export interface SessionState {
  deckTitle: string;
  order: number[];            // card ids in current order
  index: number;              // current position
  revealed: boolean;          // whether back is shown for current card
  results: Record<number, CardResult>;
  startedAt?: number;         // epoch ms for session start
  totalTimeMs: number;        // accumulated total session time
  allRated: boolean;          // true when all cards have rating
  lastSessionAt?: string;     // ISO date
  perCardStart?: number;      // timer start for current card
}

const STORAGE_KEY_PREFIX = 'flashcards:deck:';

// Storage
class StorageService {
  private key(deckTitle: string): string {
    return `${STORAGE_KEY_PREFIX}${deckTitle}`;
  }
  load(deckTitle: string): SessionState | null {
    const raw = localStorage.getItem(this.key(deckTitle));
    return raw ? JSON.parse(raw) as SessionState : null;
  }
  save(state: SessionState) {
    localStorage.setItem(this.key(state.deckTitle), JSON.stringify(state));
  }
  clear(deckTitle: string) {
    localStorage.removeItem(this.key(deckTitle));
  }
}

// Logic
class Timer {
  now(): number { return Date.now(); }
}

class SessionManager {
  private deck: Deck;
  private storage: StorageService;
  private timer: Timer;
  state: SessionState;

  constructor(deck: Deck, storage = new StorageService(), timer = new Timer()) {
    this.deck = deck;
    this.storage = storage;
    this.timer = timer;

    const saved = storage.load(deck.deckTitle);
    if (saved) {
      this.state = saved;
      return;
    }

    const order = deck.cards.map(c => c.id);
    if (deck.session.shuffle) shuffle(order);

    const results: Record<number, CardResult> = {};
    for (const id of order) results[id] = { cardId: id, timeMs: 0 };

    this.state = {
      deckTitle: deck.deckTitle,
      order,
      index: 0,
      revealed: false,
      results,
      startedAt: undefined,
      totalTimeMs: 0,
      allRated: false,
      lastSessionAt: undefined,
      perCardStart: undefined,
    };
    this.persist();
  }

  startSession() {
    if (!this.state.startedAt) {
      this.state.startedAt = this.timer.now();
    }
    this.startPerCardTimer();
    this.persist();
  }

  startPerCardTimer() {
    this.state.perCardStart = this.timer.now();
  }

  stopPerCardTimer() {
    if (this.state.perCardStart == null) return;
    const elapsed = this.timer.now() - this.state.perCardStart;
    const cardId = this.currentCardId();
    this.state.results[cardId].timeMs += elapsed;
    this.state.totalTimeMs += elapsed;
    this.state.perCardStart = undefined;
  }

  currentCardId(): number {
    return this.state.order[this.state.index];
  }

  currentCard(): Card {
    const id = this.currentCardId();
    const card = this.deck.cards.find(c => c.id === id);
    if (!card) throw new Error('Card not found');
    return card;
  }

  reveal() {
    this.state.revealed = true;
    this.persist();
  }

  rate(rating: Rating) {
    const id = this.currentCardId();
    const result = this.state.results[id];
    // rating can only be set once; then card becomes read-only
    if (result.rating) return;

    this.stopPerCardTimer();
    result.rating = rating;
    this.state.revealed = true;

    // Check all rated
    this.state.allRated = Object.values(this.state.results).every(r => !!r.rating);
    if (this.state.allRated) this.state.lastSessionAt = new Date().toISOString();

    this.persist();
    // restart per-card timer if user stays on the card
    this.startPerCardTimer();
  }

  next() {
    this.stopPerCardTimer();
    if (this.state.index < this.state.order.length - 1) {
      this.state.index++;
      this.state.revealed = false;
      this.startPerCardTimer();
      this.persist();
    }
  }

  prev() {
    this.stopPerCardTimer();
    if (this.state.index > 0) {
      this.state.index--;
      this.state.revealed = false;
      this.startPerCardTimer();
      this.persist();
    }
  }

  finishAllowed(): boolean { return this.state.allRated; }

  finish() {
    if (!this.finishAllowed()) return;
    this.stopPerCardTimer();
    this.persist();
  }

  resetSession() {
    this.storage.clear(this.deck.deckTitle);
    const fresh = new SessionManager(this.deck, this.storage, this.timer);
    this.state = fresh.state;
    this.persist();
  }

  summary() {
    const results = Object.values(this.state.results);
    const known = results.filter(r => r.rating === 'known').length;
    const unknown = results.filter(r => r.rating === 'unknown').length;
    const total = results.length;
    const avgTimeMs = total ? Math.round(this.state.totalTimeMs / total) : 0;
    const hardCards = results.filter(r => r.rating === 'unknown').map(r => this.deck.cards.find(c => c.id === r.cardId)!);
    return { known, unknown, total, avgTimeMs, hardCards, totalTimeMs: this.state.totalTimeMs };
  }

  persist() { this.storage.save(this.state); }
}

// Renderers
function renderHeader(deck: Deck, sm: SessionManager) {
  const header = document.getElementById('app-header')!;
  header.innerHTML = `
    <div class="container row" style="justify-content: space-between; align-items: center;">
      <div>
        <strong>${deck.deckTitle}</strong>
        ${sm.state.lastSessionAt 
          ? `<span class="badge">Ostatnia sesja: ${new Date(sm.state.lastSessionAt).toLocaleString()}</span>` 
          : ''}
        <div class="social-links">
          <a href="https://www.linkedin.com/in/YOUR-LINKEDIN" target="_blank">LinkedIn</a> ·
          <a href="https://github.com/YOUR-GITHUB" target="_blank">GitHub</a>
        </div>
      </div>
      <div class="row">
        <span class="badge">Fiszki: ${deck.cards.length}</span>
        <span class="badge">Postęp: ${sm.state.index + 1}/${deck.cards.length}</span>
      </div>
    </div>
  `;
}



function renderStart(deck: Deck, sm: SessionManager) {
  const app = document.getElementById('app')!;
  app.innerHTML = `
    <div class="container">
      <div class="card">
        <h2>${deck.deckTitle}</h2>
        <p>Łącznie fiszek: ${deck.cards.length}. Tryb: ${deck.session.shuffle ? 'losowy' : 'sekwencyjny'}.</p>
        <div class="space"></div>
        <div class="row">
          <button id="startBtn" class="primary">Rozpocznij sesję</button>
          <button id="resetBtn" class="secondary">Wyczyść postęp</button>
        </div>
      </div>
    </div>
  `;
  document.getElementById('startBtn')!.onclick = () => {
    sm.startSession();
    renderSession(deck, sm);
  };
  document.getElementById('resetBtn')!.onclick = () => {
    sm.resetSession();
    renderStart(deck, sm);
    renderHeader(deck, sm);
  };
}

function msToTime(ms: number) {
  const s = Math.floor(ms / 1000);
  const mm = Math.floor(s / 60).toString().padStart(2, '0');
  const ss = (s % 60).toString().padStart(2, '0');
  return `${mm}:${ss}`;
}

function renderSession(deck: Deck, sm: SessionManager) {
  const app = document.getElementById('app')!;
  const card = sm.currentCard();
  const idx = sm.state.index + 1;
  const total = deck.cards.length;

  const currentResult = sm.state.results[card.id];
  const rated = !!currentResult.rating;

  const knownCount = Object.values(sm.state.results).filter(r => r.rating === 'known').length;
  const unknownCount = Object.values(sm.state.results).filter(r => r.rating === 'unknown').length;

  app.innerHTML = `
    <div class="container">
      <div class="card">
        <div class="row" style="justify-content: space-between;">
          <h3>Fiszka ${idx}/${total}</h3>
          <span class="badge">${card.tag ?? 'bez kategorii'}</span>
        </div>
        <div class="space"></div>
        <div class="card">
          <div class="mono" style="font-size: 20px;">${card.front}</div>
        </div>
        <div class="space"></div>
        <div class="row">
          <button id="showBtn" ${sm.state.revealed ? 'disabled' : ''}>Pokaż odpowiedź</button>
        </div>
        <div class="space"></div>
        ${sm.state.revealed ? `
          <div class="card">
            <div class="mono" style="font-size: 18px;">${card.back}</div>
          </div>
          <div class="space"></div>
          <div class="row">
            <button id="knownBtn" class="primary" ${rated ? 'disabled' : ''}>Znam</button>
            <button id="unknownBtn" class="secondary" ${rated ? 'disabled' : ''}>Jeszcze nie</button>
          </div>
        ` : ''}
        <div class="space"></div>
        <div class="row">
          <button id="prevBtn">Poprzednia</button>
          <button id="nextBtn">Następna</button>
          <button id="finishBtn" class="secondary" ${sm.finishAllowed() ? '' : 'disabled'}>Zakończ</button>
        </div>
      </div>

      <div class="stat-grid">
        <div class="stat"><div><strong>Aktualna</strong></div><div>${idx}/${total}</div></div>
        <div class="stat"><div><strong>Znam</strong></div><div>${knownCount}</div></div>
        <div class="stat"><div><strong>Jeszcze nie</strong></div><div>${unknownCount}</div></div>
        <div class="stat"><div><strong>Czas sesji</strong></div><div id="totalTime">--:--</div></div>
      </div>

      ${deck.session.showTimer ? `
        <div class="card">
          <div class="row">
            <span><strong>Czas tej fiszki:</strong></span>
            <span id="cardTime" class="mono">--:--</span>
          </div>
        </div>
      ` : ''}

    </div>
  `;

  // Events
  const showBtn = document.getElementById('showBtn');
  showBtn && (showBtn.onclick = () => { sm.reveal(); renderSession(deck, sm); });

  const knownBtn = document.getElementById('knownBtn');
  knownBtn && (knownBtn.onclick = () => { sm.rate('known'); renderSession(deck, sm); });

  const unknownBtn = document.getElementById('unknownBtn');
  unknownBtn && (unknownBtn.onclick = () => { sm.rate('unknown'); renderSession(deck, sm); });

  document.getElementById('prevBtn')!.onclick = () => { sm.prev(); renderSession(deck, sm); };
  document.getElementById('nextBtn')!.onclick = () => { sm.next(); renderSession(deck, sm); };
  document.getElementById('finishBtn')!.onclick = () => {
    if (!sm.finishAllowed()) return;
    sm.finish();
    renderSummary(deck, sm);
  };

  // Timers display
  const totalTimeEl = document.getElementById('totalTime')!;
  const cardTimeEl = document.getElementById('cardTime');

  let rafId = 0;
  const tick = () => {
    const totalMs = sm.state.totalTimeMs + (sm.state.perCardStart ? (Date.now() - sm.state.perCardStart) : 0);
    totalTimeEl.textContent = msToTime(totalMs);

    if (cardTimeEl) {
      const perMs = (sm.state.perCardStart ? (Date.now() - sm.state.perCardStart) : 0) + sm.state.results[sm.currentCardId()].timeMs;
      cardTimeEl.textContent = msToTime(perMs);
    }
    rafId = requestAnimationFrame(tick);
  };
  cancelAnimationFrame(rafId);
  tick();
}

function renderSummary(deck: Deck, sm: SessionManager) {
  const app = document.getElementById('app')!;
  const s = sm.summary();

  app.innerHTML = `
    <div class="container">
      <div class="card">
        <h2>Podsumowanie sesji</h2>
        <div class="space"></div>
        <div class="stat-grid">
          <div class="stat"><div><strong>Znam</strong></div><div>${s.known}</div></div>
          <div class="stat"><div><strong>Jeszcze nie</strong></div><div>${s.unknown}</div></div>
          <div class="stat"><div><strong>Łączny czas</strong></div><div class="mono">${msToTime(s.totalTimeMs)}</div></div>
          <div class="stat"><div><strong>Średnio/fiszka</strong></div><div class="mono">${msToTime(s.avgTimeMs)}</div></div>
        </div>
        <div class="space"></div>
        <h3>Trudne fiszki</h3>
        ${s.hardCards.length ? `
          <ul>
            ${s.hardCards.map(c => `<li><span class="mono">${c.front}</span> — ${c.back}</li>`).join('')}
          </ul>
        ` : `<p>Brak.</p>`}
        <div class="space"></div>
        <div class="row">
          <button id="backBtn" class="secondary">Powrót</button>
          <button id="resetBtn">Wyczyść postęp</button>
        </div>
      </div>
    </div>
  `;

  document.getElementById('backBtn')!.onclick = () => renderStart(deck, sm);
  document.getElementById('resetBtn')!.onclick = () => { sm.resetSession(); renderStart(deck, sm); renderHeader(deck, sm); };
}

// Utils
function shuffle<T>(arr: T[]) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

// Boot
async function boot() {
  const res = await fetch('./data.json');
  const deck = await res.json() as Deck;
  const sm = new SessionManager(deck);

  renderHeader(deck, sm);
  // If a session exists and started, continue; otherwise show start screen.
  if (sm.state.startedAt) renderSession(deck, sm);
  else renderStart(deck, sm);
}

boot();
