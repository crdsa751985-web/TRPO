'use strict';

/* =========================
   Singleton: журнал действий
   ========================= */
class Journal {
  constructor() {
    if (Journal._instance) {
      return Journal._instance;
    }

    this.entries = [];
    this.subscribers = new Set();
    Journal._instance = this;
  }

  static getInstance() {
    if (!Journal._instance) {
      Journal._instance = new Journal();
    }
    return Journal._instance;
  }

  add(message) {
    this.entries.push({
      message,
      at: new Date().toLocaleTimeString('ru-RU')
    });
    this.notify();
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    callback(this.entries);
    return () => this.subscribers.delete(callback);
  }

  notify() {
    for (const callback of this.subscribers) {
      callback(this.entries);
    }
  }
}

/* =========================
   Observer: состояние и подписчики
   ========================= */
class Store {
  constructor(books) {
    this.books = books;
    this.selectedId = null;
    this.views = {};
    this.subscribers = new Set();
  }

  getState() {
    return {
      books: this.books,
      selectedId: this.selectedId,
      views: { ...this.views }
    };
  }

  subscribe(callback) {
    this.subscribers.add(callback);
    callback(this.getState());
    return () => this.subscribers.delete(callback);
  }

  emit() {
    const state = this.getState();
    for (const callback of this.subscribers) {
      callback(state);
    }
  }

  selectBook(id) {
    this.selectedId = id;
    this.views[id] = (this.views[id] || 0) + 1;
    this.emit();
  }

  addBook(book) {
    this.books = [...this.books, book];
    this.emit();
  }

  insertBook(book, index) {
    const copy = [...this.books];
    copy.splice(index, 0, book);
    this.books = copy;
    this.emit();
  }

  removeBook(id) {
    this.books = this.books.filter((book) => book.id !== id);
    if (this.selectedId === id) {
      this.selectedId = null;
    }
    this.emit();
  }
}

/* =========================
   Command: команды добавления/удаления
   ========================= */
class CommandManager {
  constructor(onChange) {
    this.history = [];
    this.onChange = onChange;
  }

  execute(command) {
    command.execute();
    this.history.push(command);
    this.onChange();
  }

  undo() {
    const command = this.history.pop();
    if (!command) return;

    command.undo();
    this.onChange();
  }
}

class AddBookCommand {
  constructor(store, book, journal) {
    this.store = store;
    this.book = book;
    this.journal = journal;
  }

  execute() {
    this.store.addBook(this.book);
    this.journal.add(`Command: добавлена книга «${this.book.title}»`);
  }

  undo() {
    this.store.removeBook(this.book.id);
    this.journal.add(`Command: отменено добавление «${this.book.title}»`);
  }
}

class DeleteBookCommand {
  constructor(store, book, journal) {
    this.store = store;
    this.book = book;
    this.journal = journal;
    this.index = store.getState().books.findIndex((item) => item.id === book.id);
  }

  execute() {
    this.store.removeBook(this.book.id);
    this.journal.add(`Command: удалена книга «${this.book.title}»`);
  }

  undo() {
    this.store.insertBook(this.book, this.index);
    this.journal.add(`Command: отменено удаление «${this.book.title}»`);
  }
}

/* =========================
   Strategy: сортировки
   ========================= */
const sortStrategies = {
  title: {
    label: 'по названию',
    sort(books) {
      return [...books].sort((a, b) => a.title.localeCompare(b.title, 'ru'));
    }
  },
  year: {
    label: 'по году: сначала новые',
    sort(books) {
      return [...books].sort((a, b) => b.year - a.year);
    }
  },
  rating: {
    label: 'по рейтингу: сначала выше',
    sort(books) {
      return [...books].sort((a, b) => b.rating - a.rating);
    }
  },
  author: {
    label: 'по автору',
    sort(books) {
      return [...books].sort((a, b) => a.author.localeCompare(b.author, 'ru'));
    }
  }
};

/* =========================
   Вспомогательные функции
   ========================= */
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => {
    const map = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };
    return map[char];
  });
}

async function loadBooks() {
  const response = await fetch('data.json');
  if (!response.ok) {
    throw new Error(`Не удалось загрузить data.json: HTTP ${response.status}`);
  }
  return response.json();
}

/* =========================
   Инициализация страницы
   ========================= */
document.addEventListener('DOMContentLoaded', async () => {
  const bookList = document.querySelector('#book-list');
  const bookCard = document.querySelector('#book-card');
  const viewsCounter = document.querySelector('#views-counter');
  const sortedList = document.querySelector('#sorted-list');
  const sortSelect = document.querySelector('#sort-select');
  const addForm = document.querySelector('#add-form');
  const undoBtn = document.querySelector('#undo-btn');
  const commandBookList = document.querySelector('#command-book-list');
  const singletonCheck = document.querySelector('#singleton-check');
  const journalList = document.querySelector('#journal');

  const journal = Journal.getInstance();

  // Показываем, что Singleton возвращает один и тот же экземпляр.
  const journalRef1 = Journal.getInstance();
  const journalRef2 = Journal.getInstance();
  singletonCheck.textContent =
    `Journal.getInstance() === Journal.getInstance(): ${journalRef1 === journalRef2}`;

  journal.subscribe((entries) => {
    journalList.innerHTML = entries
      .map((entry) => `<li><time>${escapeHtml(entry.at)}</time>${escapeHtml(entry.message)}</li>`)
      .join('');
  });

  let books;
  try {
    books = await loadBooks();
  } catch (error) {
    document.querySelector('main').innerHTML =
      `<section><h2 class="error">Ошибка загрузки данных</h2><p>${escapeHtml(error.message)}</p><p>Откройте страницу через локальный сервер, например: <code>python3 -m http.server 8000</code>.</p></section>`;
    return;
  }

  const store = new Store(books);
  const commandManager = new CommandManager(() => {
    undoBtn.disabled = commandManager.history.length === 0;
  });

  let currentStrategy = 'title';
  let lastTotalViews = 0;

  /* ---------- Observer: подписчики ---------- */
  store.subscribe((state) => {
    bookList.innerHTML = '';

    for (const book of state.books) {
      const li = document.createElement('li');
      li.dataset.id = String(book.id);
      li.className = book.id === state.selectedId ? 'selected' : '';
      li.innerHTML = `
        <strong>${escapeHtml(book.title)}</strong>
        <span>${escapeHtml(book.author)}</span>
      `;
      bookList.append(li);
    }
  });

  store.subscribe((state) => {
    const book = state.books.find((item) => item.id === state.selectedId);

    if (!book) {
      bookCard.innerHTML = '<p>Книга не выбрана.</p>';
      return;
    }

    bookCard.innerHTML = `
      <dl>
        <dt>Название</dt><dd>${escapeHtml(book.title)}</dd>
        <dt>Автор</dt><dd>${escapeHtml(book.author)}</dd>
        <dt>Год</dt><dd>${escapeHtml(book.year)}</dd>
        <dt>Рейтинг</dt><dd>${escapeHtml(book.rating)}</dd>
        <dt>Жанр</dt><dd>${escapeHtml(book.genre)}</dd>
      </dl>
    `;
  });

  store.subscribe((state) => {
    const totalViews = Object.values(state.views).reduce((sum, value) => sum + value, 0);
    const selectedViews = state.selectedId ? (state.views[state.selectedId] || 0) : 0;

    viewsCounter.innerHTML = `
      <p>Всего выборов: <strong>${totalViews}</strong></p>
      <p>Просмотров выбранной книги: <strong>${selectedViews}</strong></p>
    `;
  });

  store.subscribe((state) => {
    const totalViews = Object.values(state.views).reduce((sum, value) => sum + value, 0);

    if (totalViews > lastTotalViews) {
      const book = state.books.find((item) => item.id === state.selectedId);
      if (book) {
        journal.add(
          `Observer: выбрана книга «${book.title}», просмотров у книги: ${state.views[book.id] || 0}`
        );
      }
      lastTotalViews = totalViews;
    }
  });

  // Обработчик клика меняет только состояние, а не блоки страницы напрямую.
  bookList.addEventListener('click', (event) => {
    const item = event.target.closest('li[data-id]');
    if (!item) return;

    store.selectBook(Number(item.dataset.id));
  });

  /* ---------- Strategy ---------- */
  function renderSortedList() {
    const state = store.getState();
    const strategy = sortStrategies[currentStrategy];
    const sorted = strategy.sort(state.books);

    sortedList.innerHTML = sorted
      .map((book) => `
        <li>
          <strong>${escapeHtml(book.title)}</strong>
          <span>${escapeHtml(book.author)} · ${escapeHtml(book.year)} · рейтинг ${escapeHtml(book.rating)} · ${escapeHtml(book.genre)}</span>
        </li>
      `)
      .join('');
  }

  sortSelect.addEventListener('change', () => {
    currentStrategy = sortSelect.value;
    journal.add(`Strategy: включена сортировка «${sortStrategies[currentStrategy].label}»`);
    renderSortedList();
  });

  store.subscribe(renderSortedList);

  /* ---------- Command ---------- */
  function renderCommandBookList(state) {
    commandBookList.innerHTML = '';

    for (const book of state.books) {
      const li = document.createElement('li');
      li.className = 'command-row';
      li.innerHTML = `
        <span>
          <strong>${escapeHtml(book.title)}</strong>
          ${escapeHtml(book.author)} · ${escapeHtml(book.year)} · ${escapeHtml(book.genre)}
        </span>
        <button class="danger" type="button" data-delete-id="${book.id}">Удалить</button>
      `;
      commandBookList.append(li);
    }
  }

  store.subscribe(renderCommandBookList);

  function nextBookId() {
    const ids = store.getState().books.map((book) => book.id);
    return Math.max(0, ...ids) + 1;
  }

  addForm.addEventListener('submit', (event) => {
    event.preventDefault();

    const formData = new FormData(addForm);
    const book = {
      id: nextBookId(),
      title: String(formData.get('title') || '').trim(),
      author: String(formData.get('author') || '').trim(),
      year: Number(formData.get('year')),
      rating: Number(formData.get('rating')),
      genre: String(formData.get('genre') || '').trim()
    };

    if (!book.title || !book.author || !book.genre) return;

    commandManager.execute(new AddBookCommand(store, book, journal));
    addForm.reset();
  });

  commandBookList.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-delete-id]');
    if (!button) return;

    const id = Number(button.dataset.deleteId);
    const book = store.getState().books.find((item) => item.id === id);
    if (!book) return;

    commandManager.execute(new DeleteBookCommand(store, book, journal));
  });

  undoBtn.addEventListener('click', () => {
    commandManager.undo();
  });

  undoBtn.disabled = true;

  journal.add('Страница загружена, данные получены из data.json');
});