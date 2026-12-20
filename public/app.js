'use strict';

const state = {
  me: null,
  can: {},
  settings: {},
  categories: [],
  dishes: [],
  tables: [],
  users: [],
  page: 'dashboard',
  cart: [],
  activeTableId: '',
  activeOrderId: '',
  orderType: 'dinein',
  dishCategory: '',
  dishManageCategory: '',
  customerCount: 1,
  orderRemark: '',
  selectedOrderId: '',
  paymentMethod: 'cash',
  orderFilter: { status: 'open', date: '', search: '' },
  reportDate: '',
};

const ROLE_LABELS = {
  admin: '管理员',
  waiter: '服务员',
  kitchen: '厨房',
  cashier: '收银员',
  customer: '顾客',
};

const ROLE_OPTIONS = ['admin', 'waiter', 'kitchen', 'cashier', 'customer'];

const ITEM_STATUS_LABELS = {
  new: '待制作',
  cooking: '制作中',
  served: '已出品',
  cancelled: '已取消',
};

const PAYMENT_LABELS = {
  cash: '现金',
  wechat: '微信',
  alipay: '支付宝',
  card: '银行卡',
  other: '其他',
};

function $(selector, root) {
  return (root || document).querySelector(selector);
}

function $$(selector, root) {
  return Array.from((root || document).querySelectorAll(selector));
}

function esc(value) {
  return String(value === null || value === undefined ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function money(value) {
  const symbol = state.settings.currency || '¥';
  const number = Number(value) || 0;
  return symbol + number.toFixed(2);
}

function today() {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-');
}

function shortTime(value) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function fullTime(value) {
  if (!value) return '-';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('zh-CN', { hour12: false });
}

function calcTotalsLocal(order) {
  const subtotal = (order.items || [])
    .filter(function (item) { return item.status !== 'cancelled'; })
    .reduce(function (sum, item) { return sum + Number(item.price) * Number(item.quantity); }, 0);
  const discount = Math.min(Number(order.discount) || 0, subtotal);
  const serviceRate = Number(state.settings.serviceRate) || 0;
  const taxRate = Number(state.settings.taxRate) || 0;
  const serviceFee = ((subtotal - discount) * serviceRate) / 100;
  const tax = ((subtotal - discount) * taxRate) / 100;
  return {
    subtotal: Math.round(subtotal * 100) / 100,
    discount: Math.round(discount * 100) / 100,
    serviceFee: Math.round(serviceFee * 100) / 100,
    tax: Math.round(tax * 100) / 100,
    total: Math.round(Math.max(0, subtotal - discount + serviceFee + tax) * 100) / 100,
  };
}

function toast(message, type) {
  const root = $('#toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast ' + (type || 'info');
  el.textContent = message;
  root.appendChild(el);
  setTimeout(function () { el.remove(); }, 2800);
}

async function api(path, options) {
  const opts = Object.assign({ method: 'GET', headers: { 'Content-Type': 'application/json' } }, options || {});
  if (opts.body && typeof opts.body !== 'string') opts.body = JSON.stringify(opts.body);
  const response = await fetch(path, opts);
  let data = {};
  try { data = await response.json(); } catch (error) { data = {}; }
  if (!response.ok) {
    if (response.status === 401 && state.me) {
      state.me = null;
      renderLogin();
    }
    throw new Error(data.error || ('请求失败（' + response.status + '）'));
  }
  return data;
}

function formValues(modal) {
  const values = {};
  const form = modal.querySelector('form');
  if (!form) return values;
  const data = new FormData(form);
  data.forEach(function (value, key) {
    values[key] = typeof value === 'string' ? value.trim() : value;
  });
  return values;
}

function showModal(options) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  const wide = options.wide ? ' wide' : '';
  const force = !!options.force;
  overlay.innerHTML =
    '<div class="modal' + wide + '" role="dialog" aria-modal="true">' +
      '<div class="modal-head">' +
        '<div class="modal-title">' + esc(options.title || '提示') + '</div>' +
        (force ? '' : '<button class="modal-close" data-close type="button">×</button>') +
      '</div>' +
      '<div class="modal-body">' + (options.content || '') + '</div>' +
      '<div class="modal-foot">' +
        (force ? '' : '<button class="btn btn-ghost" data-cancel type="button">' + esc(options.cancelText || '取消') + '</button>') +
        '<button class="btn btn-primary" data-confirm type="button">' + esc(options.confirmText || '保存') + '</button>' +
      '</div>' +
    '</div>';
  document.body.appendChild(overlay);

  let closed = false;
  function close(cancelled) {
    if (closed) return;
    closed = true;
    overlay.remove();
    if (cancelled && typeof options.onCancel === 'function') options.onCancel();
  }

  const closeButton = overlay.querySelector('[data-close]');
  if (closeButton) closeButton.addEventListener('click', function () { close(true); });
  const cancelButton = overlay.querySelector('[data-cancel]');
  if (cancelButton) cancelButton.addEventListener('click', function () { close(true); });
  if (!force) {
    overlay.addEventListener('click', function (event) {
      if (event.target === overlay) close(true);
    });
  }

  const confirmButton = overlay.querySelector('[data-confirm]');
  confirmButton.addEventListener('click', async function () {
    confirmButton.disabled = true;
    try {
      const result = await options.onConfirm(overlay);
      if (result !== false) close(false);
    } catch (error) {
      toast(error.message || '操作失败', 'error');
    } finally {
      confirmButton.disabled = false;
    }
  });

  const firstInput = overlay.querySelector('input, select, textarea');
  if (firstInput) setTimeout(function () { firstInput.focus(); }, 50);

  return { overlay: overlay, close: function () { close(false); } };
}

function confirmDialog(message) {
  return new Promise(function (resolve) {
    showModal({
      title: '请确认',
      content: '<p style="margin:0;line-height:1.7">' + esc(message) + '</p>',
      confirmText: '确定',
      cancelText: '取消',
      onConfirm: function () { resolve(true); },
      onCancel: function () { resolve(false); },
    });
  });
}

function openPasswordModal(force) {
  const content =
    '<form id="password-form">' +
      '<div class="form-group"><label class="form-label" for="old-password">当前密码</label>' +
      '<input class="input" id="old-password" name="oldPassword" type="password" autocomplete="current-password" required></div>' +
      '<div class="form-group"><label class="form-label" for="new-password">新密码（至少 6 位）</label>' +
      '<input class="input" id="new-password" name="newPassword" type="password" autocomplete="new-password" required minlength="6"></div>' +
      '<div class="form-group"><label class="form-label" for="confirm-password">确认新密码</label>' +
      '<input class="input" id="confirm-password" name="confirmPassword" type="password" autocomplete="new-password" required minlength="6"></div>' +
      (force ? '<div class="login-hint">为了账号安全，首次登录后请先修改默认密码。</div>' : '') +
    '</form>';
  showModal({
    title: force ? '首次登录请修改密码' : '修改密码',
    content: content,
    confirmText: '确认修改',
    cancelText: '稍后再说',
    force: !!force,
    onConfirm: async function (modal) {
      const values = formValues(modal);
      if (values.newPassword !== values.confirmPassword) throw new Error('两次输入的新密码不一致');
      const result = await api('/api/auth/change-password', {
        method: 'POST',
        body: { oldPassword: values.oldPassword, newPassword: values.newPassword },
      });
      state.me = result.user;
      toast('密码修改成功', 'success');
      await loadBootstrap();
    },
  });
}

async function init() {
  try {
    const requestedPage = new URLSearchParams(window.location.search).get('page');
    if (requestedPage) state.page = requestedPage;
    const result = await api('/api/auth/me');
    state.me = result.user;
    await loadBootstrap();
    renderApp();
    if (state.me.mustChangePassword) openPasswordModal(true);
  } catch (error) {
    renderLogin();
  }
}

async function loadBootstrap() {
  const data = await api('/api/bootstrap');
  state.me = data.user;
  state.settings = data.settings || {};
  state.categories = data.categories || [];
  state.dishes = data.dishes || [];
  state.tables = data.tables || [];
  state.users = data.users || [];
  state.can = data.can || {};
}

function renderLogin() {
  $('#app').innerHTML =
    '<div class="login-page">' +
      '<div class="login-card">' +
        '<div class="login-logo">菜</div>' +
        '<h1 class="login-title">点菜系统</h1>' +
        '<p class="login-subtitle">局域网收银与订单管理</p>' +
        '<form id="login-form">' +
          '<div class="form-group"><label class="form-label" for="login-username">登录账号</label>' +
          '<input class="input" id="login-username" name="username" autocomplete="username" required placeholder="请输入账号"></div>' +
          '<div class="form-group"><label class="form-label" for="login-password">密码</label>' +
          '<input class="input" id="login-password" name="password" type="password" autocomplete="current-password" required placeholder="请输入密码"></div>' +
          '<button class="btn btn-primary btn-lg btn-block" type="submit">登录</button>' +
        '</form>' +
        '<div class="login-hint">初始管理员账号：<strong>admin</strong>，初始密码：<strong>123456</strong>。首次登录会要求修改密码。</div>' +
      '</div>' +
    '</div>';

  $('#login-form').addEventListener('submit', async function (event) {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await api('/api/auth/login', {
        method: 'POST',
        body: {
          username: $('#login-username').value,
          password: $('#login-password').value,
        },
      });
      state.me = result.user;
      await loadBootstrap();
      renderApp();
      if (state.me.mustChangePassword) openPasswordModal(true);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });
}

function navItems() {
  const can = state.can || {};
  const items = [
    { id: 'dashboard', label: '经营概览' },
    can.order && { id: 'order', label: '点菜台' },
    can.kitchen && { id: 'kitchen', label: '厨房出品' },
    can.cashier && { id: 'cashier', label: '收银台' },
    { id: 'orders', label: '订单查询' },
    can.reports && { id: 'reports', label: '营业报表' },
    can.manage && { id: 'dishes', label: '菜品管理' },
    can.manage && { id: 'tables', label: '桌台管理' },
    can.manage && { id: 'users', label: '用户管理' },
    can.manage && { id: 'settings', label: '系统设置' },
  ];
  return items.filter(Boolean);
}

function renderApp() {
  const items = navItems();
  if (!items.some(function (item) { return item.id === state.page; })) state.page = 'dashboard';
  const navHtml = items.map(function (item) {
    return '<button class="nav-item' + (state.page === item.id ? ' active' : '') + '" data-page="' + item.id + '" type="button">' +
      '<span class="nav-dot"></span><span>' + esc(item.label) + '</span></button>';
  }).join('');
  const roleLabel = ROLE_LABELS[state.me.role] || state.me.role;
  const app = $('#app');
  app.innerHTML =
    '<div class="layout">' +
      '<aside class="sidebar">' +
        '<div class="brand"><div class="brand-name">点菜系统</div><div class="brand-sub">局域网版</div></div>' +
        '<nav class="nav">' + navHtml + '</nav>' +
        '<div class="sidebar-footer">数据保存在本机<br>请定期备份</div>' +
      '</aside>' +
      '<div class="main">' +
        '<header class="topbar">' +
          '<div><div class="topbar-title">' + esc(state.settings.restaurantName || '点菜系统') + '</div>' +
          '<div class="topbar-sub">' + esc(new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })) + '</div></div>' +
          '<div class="topbar-actions">' +
            '<div class="user-badge"><div class="avatar">' + esc((state.me.name || state.me.username).slice(0, 1)) + '</div>' +
            '<div><div>' + esc(state.me.name || state.me.username) + '</div><div class="role-tag">' + esc(roleLabel) + '</div></div></div>' +
            '<button class="btn btn-ghost btn-sm" id="customer-page-btn" type="button">顾客端</button>' +
            '<button class="btn btn-ghost btn-sm" id="change-password-btn" type="button">修改密码</button>' +
            '<button class="btn btn-ghost btn-sm" id="logout-btn" type="button">退出</button>' +
          '</div>' +
        '</header>' +
        '<main id="page" class="page"><div class="loading">加载中...</div></main>' +
      '</div>' +
    '</div>';

  $$('.nav-item').forEach(function (button) {
    button.addEventListener('click', function () {
      state.page = button.dataset.page;
      renderApp();
    });
  });
  $('#customer-page-btn').addEventListener('click', function () { window.open('/customer.html', '_blank'); });
  $('#change-password-btn').addEventListener('click', function () { openPasswordModal(false); });
  $('#logout-btn').addEventListener('click', logout);
  renderPage();
}

function setPage(html) {
  const page = $('#page');
  if (page) page.innerHTML = html;
}

async function renderPage() {
  setPage('<div class="loading">加载中...</div>');
  try {
    switch (state.page) {
      case 'order': await renderOrderPage(); break;
      case 'kitchen': await renderKitchenPage(); break;
      case 'cashier': await renderCashierPage(); break;
      case 'orders': await renderOrdersPage(); break;
      case 'dishes': await renderDishesPage(); break;
      case 'tables': await renderTablesPage(); break;
      case 'users': await renderUsersPage(); break;
      case 'reports': await renderReportsPage(); break;
      case 'settings': await renderSettingsPage(); break;
      default: await renderDashboard();
    }
  } catch (error) {
    setPage('<div class="card"><div class="empty"><div class="empty-title">加载失败</div><div>' + esc(error.message) + '</div></div></div>');
  }
}

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch (error) { /* ignore */ }
  state.me = null;
  state.page = 'dashboard';
  renderLogin();
}

/* ---------- 经营概览 ---------- */
async function renderDashboard() {
  const ordersResult = await api('/api/orders?status=open');
  const orders = ordersResult.orders || [];
  let report = null;
  if (state.can.reports) {
    try { report = await api('/api/reports/summary'); } catch (error) { report = null; }
  }
  const cooking = orders.reduce(function (sum, order) {
    return sum + (order.items || []).filter(function (item) {
      return item.status === 'new' || item.status === 'cooking';
    }).length;
  }, 0);

  const quick = [];
  if (state.can.order) quick.push('<button class="btn btn-primary" data-go="order" type="button">开始点菜</button>');
  if (state.can.cashier) quick.push('<button class="btn btn-success" data-go="cashier" type="button">前往收银</button>');
  if (state.can.kitchen) quick.push('<button class="btn btn-warning" data-go="kitchen" type="button">厨房出品</button>');

  setPage(
    '<div class="page-head"><div><h1 class="page-title">经营概览</h1><p class="page-desc">今日营业情况与快捷操作</p></div>' +
    '<div class="page-tools">' + quick.join('') + '</div></div>' +
    '<div class="stat-grid">' +
      statCard('今日营业额', report ? money(report.revenue) : '—', report ? '已结账 ' + report.orderCount + ' 单' : '无查看权限', '¥') +
      statCard('今日订单', report ? String(report.orderCount) : '—', '按结账时间统计', '#') +
      statCard('待结账', String(orders.length), '未结账订单', '单') +
      statCard('出品中', String(report ? report.kitchenItemCount : cooking), '待制作 / 制作中', '厨') +
    '</div>' +
    '<div class="card"><h2 class="card-title">当前未结账订单</h2>' +
      (orders.length
        ? '<div class="table-wrap"><table><thead><tr><th>单号</th><th>桌台</th><th>人数</th><th>菜品数</th><th>金额</th><th>下单时间</th><th>状态</th></tr></thead><tbody>' +
          orders.slice(0, 10).map(function (order) {
            return '<tr><td>' + esc(order.code) + '</td><td>' + esc(order.tableName) + '</td><td>' + esc(order.customerCount) + '</td><td>' + esc(order.itemCount) + '</td><td class="right">' + money(order.totals.total) + '</td><td>' + esc(shortTime(order.createdAt)) + '</td><td><span class="badge badge-orange">进行中</span></td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<div class="empty"><div class="empty-title">暂无未结账订单</div><div>可以从点菜台创建新订单</div></div>') +
    '</div>'
  );

  $$('[data-go]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.page = button.dataset.go;
      renderApp();
    });
  });
}

function statCard(label, value, note, icon) {
  return '<div class="card stat-card"><div class="stat-label">' + esc(label) + '</div>' +
    '<div class="stat-value">' + esc(value) + '</div>' +
    '<div class="stat-note">' + esc(note) + '</div>' +
    '<div class="stat-icon">' + esc(icon) + '</div></div>';
}

/* ---------- 点菜台 ---------- */
async function renderOrderPage() {
  const data = await api('/api/bootstrap');
  state.categories = data.categories || [];
  state.dishes = data.dishes || [];
  state.tables = data.tables || [];

  const categoryChips = state.categories.map(function (category) {
    return '<button class="chip' + (state.dishCategory === category.id ? ' active' : '') + '" data-category="' + category.id + '" type="button">' + esc(category.name) + '</button>';
  }).join('');
  const tableOptions = state.tables.map(function (table) {
    return '<option value="' + table.id + '"' + (state.activeTableId === table.id ? ' selected' : '') + '>' + esc(table.name) + '（' + esc(table.seats) + '人）</option>';
  }).join('');

  setPage(
    '<div class="page-head"><div><h1 class="page-title">点菜台</h1><p class="page-desc">选择桌台、添加菜品，支持对已有订单继续加菜</p></div></div>' +
    '<div class="order-layout">' +
      '<section class="card">' +
        '<div class="order-toolbar">' +
          '<select class="select" id="order-type"><option value="dinein"' + (state.orderType === 'dinein' ? ' selected' : '') + '>堂食</option><option value="takeout"' + (state.orderType === 'takeout' ? ' selected' : '') + '>外卖</option></select>' +
          '<select class="select" id="table-select"' + (state.orderType === 'takeout' ? ' disabled' : '') + '><option value="">请选择桌台</option>' + tableOptions + '</select>' +
          '<input class="input" id="customer-count" type="number" min="1" max="99" value="' + esc(state.customerCount) + '" title="用餐人数">' +
          '<input class="input search" id="dish-search" type="search" placeholder="搜索菜品名称或描述">' +
        '</div>' +
        '<div class="chip-row"><button class="chip' + (state.dishCategory === '' ? ' active' : '') + '" data-category="" type="button">全部</button>' + categoryChips + '</div>' +
        '<div id="dish-grid" class="dish-grid"></div>' +
      '</section>' +
      '<aside class="card cart-panel">' +
        '<div class="cart-head"><h2 class="card-title" style="margin:0">当前订单</h2><span class="badge badge-blue" id="cart-count">0 项</span></div>' +
        '<div id="cart-order-info" class="cart-info"></div>' +
        '<div id="cart-items" class="cart-items"></div>' +
        '<div class="cart-summary">' +
          '<div class="summary-line"><span>菜品合计</span><span id="cart-subtotal">' + money(0) + '</span></div>' +
          '<div class="summary-line"><span>服务费 / 税费</span><span id="cart-extra">' + money(0) + '</span></div>' +
          '<div class="summary-line summary-total"><span>应付</span><span id="cart-total">' + money(0) + '</span></div>' +
        '</div>' +
        '<div class="form-group"><label class="form-label" for="order-remark">订单备注</label><textarea class="textarea" id="order-remark" placeholder="例如：少辣、不要香菜">' + esc(state.orderRemark) + '</textarea></div>' +
        '<button class="btn btn-primary btn-lg btn-block" id="submit-order" type="button">' + (state.activeOrderId ? '确认加菜' : '提交订单') + '</button>' +
      '</aside>' +
    '</div>'
  );

  $('#order-type').addEventListener('change', function (event) {
    state.orderType = event.target.value;
    state.activeOrderId = '';
    state.cart = [];
    renderOrderPage();
  });
  $('#table-select').addEventListener('change', function (event) {
    if (event.target.value) selectTable(event.target.value);
  });
  $('#customer-count').addEventListener('change', function (event) {
    state.customerCount = Math.max(1, Number(event.target.value) || 1);
    event.target.value = state.customerCount;
  });
  $('#order-remark').addEventListener('input', function (event) {
    state.orderRemark = event.target.value;
  });
  $('#dish-search').addEventListener('input', renderDishGrid);
  $$('[data-category]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.dishCategory = button.dataset.category;
      renderOrderPage();
    });
  });
  $('#submit-order').addEventListener('click', submitOrder);

  renderDishGrid();
  renderCart();
  if (state.orderType === 'dinein' && state.activeTableId) {
    const table = state.tables.find(function (item) { return item.id === state.activeTableId; });
    if (table) await selectTable(state.activeTableId);
  }
}

function renderDishGrid() {
  const grid = $('#dish-grid');
  if (!grid) return;
  const searchEl = $('#dish-search');
  const keyword = searchEl ? searchEl.value.trim().toLowerCase() : '';
  const list = state.dishes.filter(function (dish) {
    const matchCategory = !state.dishCategory || dish.categoryId === state.dishCategory;
    const text = (dish.name + ' ' + (dish.description || '') + ' ' + (dish.spicy || '')).toLowerCase();
    return matchCategory && (!keyword || text.indexOf(keyword) !== -1);
  });

  if (!list.length) {
    grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><div class="empty-title">没有匹配的菜品</div><div>换个分类或关键词试试</div></div>';
    return;
  }

  grid.innerHTML = list.map(function (dish) {
    return '<div class="dish-card">' +
      (dish.image
        ? '<img class="dish-image" src="' + esc(dish.image) + '" alt="' + esc(dish.name) + '">'
        : '<div class="dish-image dish-image-empty">暂无图片</div>') +
      '<div class="dish-name">' + esc(dish.name) + '</div>' +
      '<div class="dish-desc">' + esc(dish.description || '暂无描述') + '</div>' +
      '<div class="dish-bottom"><div><span class="dish-price">' + money(dish.price) + '</span>' +
      (dish.spicy ? '<span class="dish-spicy">' + esc(dish.spicy) + '</span>' : '') + '</div>' +
      '<button class="btn btn-primary btn-sm add-dish" data-id="' + dish.id + '" type="button">添加</button></div>' +
      '</div>';
  }).join('');

  $$('.add-dish').forEach(function (button) {
    button.addEventListener('click', function () { addToCart(button.dataset.id); });
  });
}

function addToCart(dishId) {
  const dish = state.dishes.find(function (item) { return item.id === dishId; });
  if (!dish) return;
  const existing = state.cart.find(function (item) { return item.dishId === dishId && !item.note; });
  if (existing) existing.quantity += 1;
  else state.cart.push({ dishId: dish.id, name: dish.name, price: dish.price, quantity: 1, note: '' });
  renderCart();
}

async function selectTable(tableId) {
  state.activeTableId = tableId;
  const table = state.tables.find(function (item) { return item.id === tableId; });
  if (!table) return;
  const result = await api('/api/orders?status=open&table=' + encodeURIComponent(table.name));
  const existing = (result.orders || []).find(function (order) {
    return order.type === 'dinein' && order.tableId === table.id;
  });
  if (existing) {
    state.activeOrderId = existing.id;
    state.cart = existing.items.filter(function (item) { return item.status !== 'cancelled'; }).map(function (item) {
      return {
        dishId: item.dishId,
        name: item.name,
        price: item.price,
        quantity: item.quantity,
        note: item.note || '',
        itemId: item.id,
      };
    });
    state.customerCount = existing.customerCount || 1;
    state.orderRemark = existing.remark || '';
    toast('已载入该桌未结账订单');
  } else {
    state.activeOrderId = '';
    state.cart = [];
    state.customerCount = 1;
    state.orderRemark = '';
  }
  const countInput = $('#customer-count');
  if (countInput) countInput.value = state.customerCount;
  const remarkInput = $('#order-remark');
  if (remarkInput) remarkInput.value = state.orderRemark;
  const submit = $('#submit-order');
  if (submit) submit.textContent = state.activeOrderId ? '确认加菜' : '提交订单';
  renderCart();
}

function renderCart() {
  const container = $('#cart-items');
  if (!container) return;
  const table = state.tables.find(function (item) { return item.id === state.activeTableId; });
  const info = state.orderType === 'takeout'
    ? '外卖订单'
    : (table ? '桌台：' + table.name : '请先选择桌台');
  $('#cart-order-info').innerHTML = '<strong>' + esc(info) + '</strong><div class="muted small">' +
    (state.activeOrderId ? '订单号 ' + esc(state.activeOrderId.slice(-8)) : '新订单') + '</div>';

  if (!state.cart.length) {
    container.innerHTML = '<div class="empty"><div class="empty-title">购物车为空</div><div>点击左侧菜品添加</div></div>';
  } else {
    container.innerHTML = state.cart.map(function (item, index) {
      return '<div class="cart-item">' +
        '<div class="cart-item-top"><div class="cart-item-name">' + esc(item.name) + '</div>' +
        '<div class="cart-item-price">' + money(item.price * item.quantity) + '</div></div>' +
        '<div class="cart-item-controls">' +
          '<button class="qty-btn" data-qty="-1" data-index="' + index + '" type="button">−</button>' +
          '<span class="qty-value">' + esc(item.quantity) + '</span>' +
          '<button class="qty-btn" data-qty="1" data-index="' + index + '" type="button">+</button>' +
          '<button class="btn btn-ghost btn-sm" data-remove="' + index + '" type="button">删除</button>' +
        '</div>' +
        '<input class="input cart-note" data-note="' + index + '" value="' + esc(item.note) + '" placeholder="备注（可选）">' +
      '</div>';
    }).join('');
  }

  const itemCount = state.cart.reduce(function (sum, item) { return sum + item.quantity; }, 0);
  const subtotal = state.cart.reduce(function (sum, item) { return sum + item.price * item.quantity; }, 0);
  const extra = (subtotal * ((Number(state.settings.serviceRate) || 0) + (Number(state.settings.taxRate) || 0))) / 100;
  $('#cart-count').textContent = itemCount + ' 份';
  $('#cart-subtotal').textContent = money(subtotal);
  $('#cart-extra').textContent = money(extra);
  $('#cart-total').textContent = money(subtotal + extra);

  $$('[data-qty]', container).forEach(function (button) {
    button.addEventListener('click', function () {
      const index = Number(button.dataset.index);
      const delta = Number(button.dataset.qty);
      state.cart[index].quantity += delta;
      if (state.cart[index].quantity <= 0) state.cart.splice(index, 1);
      renderCart();
    });
  });
  $$('[data-remove]', container).forEach(function (button) {
    button.addEventListener('click', function () {
      state.cart.splice(Number(button.dataset.remove), 1);
      renderCart();
    });
  });
  $$('[data-note]', container).forEach(function (input) {
    input.addEventListener('input', function () {
      state.cart[Number(input.dataset.note)].note = input.value;
    });
  });
}

async function submitOrder() {
  if (!state.cart.length) {
    toast('请先选择菜品', 'warning');
    return;
  }
  const button = $('#submit-order');
  button.disabled = true;
  try {
    const items = state.cart.map(function (item) {
      return { dishId: item.dishId, quantity: item.quantity, note: item.note || '' };
    });
    if (state.activeOrderId) {
      await api('/api/orders/' + state.activeOrderId + '/items', { method: 'POST', body: { items: items } });
      toast('加菜成功', 'success');
      await selectTable(state.activeTableId);
    } else {
      const result = await api('/api/orders', {
        method: 'POST',
        body: {
          type: state.orderType,
          tableId: state.orderType === 'dinein' ? state.activeTableId : null,
          tableName: state.orderType === 'takeout' ? '外卖' : '',
          customerCount: Number($('#customer-count').value) || 1,
          remark: $('#order-remark').value,
          items: items,
        },
      });
      state.activeOrderId = result.order.id;
      toast('下单成功，单号 ' + result.order.code, 'success');
      if (state.orderType === 'dinein') await selectTable(state.activeTableId);
      else {
        state.cart = [];
        state.activeOrderId = '';
        renderCart();
      }
    }
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    button.disabled = false;
  }
}

/* ---------- 厨房出品 ---------- */
async function renderKitchenPage() {
  const kitchenResult = await api('/api/kitchen');
  const ordersResult = await api('/api/orders?status=open');
  const kitchenItems = kitchenResult.items || [];
  const served = [];
  for (const order of ordersResult.orders || []) {
    for (const item of order.items || []) {
      if (item.status === 'served') {
        served.push(Object.assign({}, item, {
          orderId: order.id,
          orderCode: order.code,
          tableName: order.tableName,
        }));
      }
    }
  }

  function itemHtml(item, status) {
    let action = '';
    if (status === 'new') action = '<button class="btn btn-sm btn-primary" data-item-action="cooking" data-order="' + item.orderId + '" data-item="' + item.id + '" type="button">开始制作</button>';
    if (status === 'cooking') action = '<button class="btn btn-sm btn-success" data-item-action="served" data-order="' + item.orderId + '" data-item="' + item.id + '" type="button">出品完成</button>';
    if (status === 'served') action = '<span class="badge badge-green">已完成</span>';
    return '<div class="kitchen-item ' + status + '">' +
      '<div class="kitchen-item-top"><div><strong>' + esc(item.name) + '</strong>' +
      (item.note ? '<div class="small muted">备注：' + esc(item.note) + '</div>' : '') + '</div>' +
      '<div class="kitchen-qty">×' + esc(item.quantity) + '</div></div>' +
      '<div class="kitchen-meta">' + esc(item.tableName) + ' · ' + esc(item.orderCode) + ' · ' + esc(shortTime(item.createdAt || item.orderCreatedAt)) + '</div>' +
      '<div style="margin-top:10px;text-align:right">' + action + '</div>' +
      '</div>';
  }

  function column(title, badgeClass, list, status) {
    return '<section class="card kitchen-column"><div class="spread" style="margin-bottom:12px"><h2 class="card-title" style="margin:0">' + title + '</h2>' +
      '<span class="badge ' + badgeClass + '">' + list.length + '</span></div>' +
      (list.length ? list.map(function (item) { return itemHtml(item, status); }).join('') : '<div class="empty"><div class="empty-title">暂无菜品</div></div>') +
      '</section>';
  }

  setPage(
    '<div class="page-head"><div><h1 class="page-title">厨房出品</h1><p class="page-desc">按订单顺序更新菜品制作状态</p></div>' +
    '<button class="btn btn-ghost" id="kitchen-refresh" type="button">刷新</button></div>' +
    '<div class="kitchen-board">' +
      column('待制作', 'badge-orange', kitchenItems.filter(function (item) { return item.status === 'new'; }), 'new') +
      column('制作中', 'badge-blue', kitchenItems.filter(function (item) { return item.status === 'cooking'; }), 'cooking') +
      column('已出品', 'badge-green', served, 'served') +
    '</div>'
  );

  $('#kitchen-refresh').addEventListener('click', renderKitchenPage);
  $$('[data-item-action]').forEach(function (button) {
    button.addEventListener('click', async function () {
      button.disabled = true;
      try {
        await api('/api/orders/' + button.dataset.order + '/items/' + button.dataset.item, {
          method: 'PATCH',
          body: { status: button.dataset.itemAction },
        });
        toast('状态已更新', 'success');
        await renderKitchenPage();
      } catch (error) {
        toast(error.message, 'error');
        button.disabled = false;
      }
    });
  });
}

/* ---------- 收银台 ---------- */
async function renderCashierPage() {
  const openResult = await api('/api/orders?status=open');
  const paidResult = await api('/api/orders?status=paid&date=' + today());
  const orders = openResult.orders || [];
  const paidOrders = paidResult.orders || [];
  if (!orders.some(function (order) { return order.id === state.selectedOrderId; })) {
    state.selectedOrderId = orders.length ? orders[0].id : '';
  }
  const selected = orders.find(function (order) { return order.id === state.selectedOrderId; }) || null;

  const listHtml = orders.length ? orders.map(function (order) {
    return '<div class="order-list-item' + (order.id === state.selectedOrderId ? ' selected' : '') + '" data-order="' + order.id + '">' +
      '<div class="order-list-title"><span>' + esc(order.code) + '</span><span class="order-list-total">' + money(order.totals.total) + '</span></div>' +
      '<div class="order-list-meta">' + esc(order.tableName) + ' · ' + esc(order.itemCount) + ' 份 · ' + esc(shortTime(order.createdAt)) + ' · ' + esc(order.waiter || '-') + '</div>' +
      '</div>';
  }).join('') : '<div class="empty"><div class="empty-title">暂无待结账订单</div></div>';

  const paidHtml = paidOrders.length ? paidOrders.slice(0, 12).map(function (order) {
    return '<tr><td>' + esc(order.code) + '</td><td>' + esc(order.tableName) + '</td><td>' + money(order.totals.total) + '</td><td>' + esc(PAYMENT_LABELS[order.paymentMethod] || order.paymentMethod || '-') + '</td><td>' + esc(shortTime(order.paidAt)) + '</td>' +
      '<td class="actions"><button class="btn btn-ghost btn-sm" data-print="' + order.id + '" type="button">打印小票</button></td></tr>';
  }).join('') : '<tr><td colspan="6"><div class="empty">今日暂无已结账订单</div></td></tr>';

  setPage(
    '<div class="page-head"><div><h1 class="page-title">收银台</h1><p class="page-desc">选择订单，输入优惠并收款</p></div>' +
    '<button class="btn btn-ghost" id="cashier-refresh" type="button">刷新</button></div>' +
    '<div class="cashier-layout">' +
      '<div>' +
        '<section class="card"><h2 class="card-title">待结账订单（' + orders.length + '）</h2><div class="order-list">' + listHtml + '</div></section>' +
        '<section class="card" style="margin-top:16px"><h2 class="card-title">今日已结账（' + paidOrders.length + '）</h2>' +
          '<div class="table-wrap"><table><thead><tr><th>单号</th><th>桌台</th><th>实收</th><th>方式</th><th>时间</th><th>操作</th></tr></thead><tbody>' + paidHtml + '</tbody></table></div>' +
        '</section>' +
      '</div>' +
      '<aside class="card cashier-detail"><h2 class="card-title">结算详情</h2><div id="cashier-detail">' + cashierDetailHtml(selected) + '</div></aside>' +
    '</div>'
  );

  $('#cashier-refresh').addEventListener('click', renderCashierPage);
  $$('.order-list-item').forEach(function (item) {
    item.addEventListener('click', function () {
      state.selectedOrderId = item.dataset.order;
      renderCashierPage();
    });
  });
  bindCashierDetail(selected);
  $$('[data-print]').forEach(function (button) {
    button.addEventListener('click', function () {
      const order = paidOrders.find(function (item) { return item.id === button.dataset.print; });
      if (order) printReceipt(order);
    });
  });
}

function cashierDetailHtml(order) {
  if (!order) return '<div class="empty"><div class="empty-title">请选择订单</div><div>从左侧选择一笔待结账订单</div></div>';
  const items = (order.items || []).filter(function (item) { return item.status !== 'cancelled'; }).map(function (item) {
    return '<tr><td>' + esc(item.name) + (item.note ? '<div class="small muted">' + esc(item.note) + '</div>' : '') + '</td><td class="right">' + esc(item.quantity) + '</td><td class="right">' + money(item.price) + '</td><td class="right">' + money(item.price * item.quantity) + '</td></tr>';
  }).join('');
  const methods = ['cash', 'wechat', 'alipay', 'card', 'other'].map(function (key) {
    return '<button class="pay-method' + (state.paymentMethod === key ? ' active' : '') + '" data-pay="' + key + '" type="button">' + PAYMENT_LABELS[key] + '</button>';
  }).join('');

  return '<div class="cart-info"><strong>' + esc(order.code) + '</strong><div class="muted small">' + esc(order.tableName) + ' · ' + esc(order.customerCount) + ' 人 · ' + esc(order.waiter || '-') + ' 下单</div></div>' +
    '<div class="table-wrap"><table><thead><tr><th>菜品</th><th class="right">数量</th><th class="right">单价</th><th class="right">小计</th></tr></thead><tbody>' + items + '</tbody></table></div>' +
    '<div class="cart-summary" style="margin-top:14px">' +
      '<div class="summary-line"><span>菜品合计</span><span>' + money(order.totals.subtotal) + '</span></div>' +
      '<div class="summary-line"><span>服务费</span><span>' + money(order.totals.serviceFee) + '</span></div>' +
      '<div class="summary-line"><span>税费</span><span>' + money(order.totals.tax) + '</span></div>' +
      '<div class="summary-line summary-total"><span>应收（未减优惠）</span><span id="cashier-total">' + money(order.totals.total) + '</span></div>' +
    '</div>' +
    '<div class="form-grid">' +
      '<div class="form-group"><label class="form-label" for="discount-input">优惠金额</label>' +
      '<input class="input" id="discount-input" type="number" min="0" max="' + order.totals.subtotal + '" step="0.01" value="0"></div>' +
      '<div class="form-group"><label class="form-label" for="paid-amount">收到现金</label>' +
      '<input class="input" id="paid-amount" type="number" min="0" step="0.01" value="' + Number(order.totals.total).toFixed(2) + '"></div>' +
      '<div class="form-group form-full"><label class="form-label" for="checkout-remark">结账备注</label>' +
      '<input class="input" id="checkout-remark" placeholder="可选"></div>' +
      '<div class="form-group form-full"><span class="badge badge-green" id="change-display">找零：' + money(0) + '</span></div>' +
    '</div>' +
    '<div class="form-label">支付方式</div><div class="pay-methods">' + methods + '</div>' +
    '<button class="btn btn-success btn-lg btn-block" id="checkout-btn" type="button">确认收款</button>';
}

function bindCashierDetail(order) {
  if (!order) return;
  const discountInput = $('#discount-input');
  const paidInput = $('#paid-amount');
  const changeDisplay = $('#change-display');
  let currentTotal = order.totals.total;
  let paidTouched = false;

  function updateChange() {
    const paid = Number(paidInput.value) || 0;
    const change = Math.max(0, paid - currentTotal);
    changeDisplay.textContent = '找零：' + money(change);
    changeDisplay.className = 'badge ' + (change > 0 ? 'badge-blue' : 'badge-green');
  }

  function updateTotal() {
    const discount = Number(discountInput.value) || 0;
    currentTotal = Math.max(0, order.totals.total - discount);
    $('#cashier-total').textContent = money(currentTotal);
    if (!paidTouched) paidInput.value = currentTotal.toFixed(2);
    updateChange();
  }

  discountInput.addEventListener('input', updateTotal);
  paidInput.addEventListener('input', function () {
    paidTouched = true;
    updateChange();
  });
  updateTotal();
  $$('[data-pay]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.paymentMethod = button.dataset.pay;
      $$('[data-pay]').forEach(function (item) { item.classList.remove('active'); });
      button.classList.add('active');
    });
  });
  $('#checkout-btn').addEventListener('click', async function () {
    const button = this;
    button.disabled = true;
    try {
      const result = await api('/api/orders/' + order.id + '/checkout', {
        method: 'POST',
        body: {
          discount: Number(discountInput.value) || 0,
          paidAmount: Number(paidInput.value) || 0,
          paymentMethod: state.paymentMethod,
          remark: $('#checkout-remark').value,
        },
      });
      toast('结账成功，实收 ' + money(result.order.totals.total), 'success');
      state.selectedOrderId = result.order.id;
      state.paymentMethod = 'cash';
      await renderCashierPage();
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
    }
  });
}

/* ---------- 订单查询 ---------- */
async function renderOrdersPage() {
  const filter = state.orderFilter;
  let url = '/api/orders?status=' + encodeURIComponent(filter.status || 'all');
  if (filter.date) url += '&date=' + encodeURIComponent(filter.date);
  const result = await api(url);
  let orders = result.orders || [];
  if (filter.search) {
    const keyword = filter.search.toLowerCase();
    orders = orders.filter(function (order) {
      return (order.code + ' ' + order.tableName + ' ' + (order.remark || '')).toLowerCase().indexOf(keyword) !== -1;
    });
  }

  const statusBadge = function (status) {
    if (status === 'open') return '<span class="badge badge-orange">进行中</span>';
    if (status === 'paid') return '<span class="badge badge-green">已结账</span>';
    if (status === 'cancelled') return '<span class="badge badge-red">已取消</span>';
    return '<span class="badge">' + esc(status) + '</span>';
  };

  setPage(
    '<div class="page-head"><div><h1 class="page-title">订单查询</h1><p class="page-desc">按状态、日期和关键词查找订单</p></div></div>' +
    '<div class="card" style="margin-bottom:16px"><div class="row-wrap">' +
      '<select class="select" id="order-status-filter"><option value="all"' + (filter.status === 'all' ? ' selected' : '') + '>全部状态</option><option value="open"' + (filter.status === 'open' ? ' selected' : '') + '>进行中</option><option value="paid"' + (filter.status === 'paid' ? ' selected' : '') + '>已结账</option><option value="cancelled"' + (filter.status === 'cancelled' ? ' selected' : '') + '>已取消</option></select>' +
      '<input class="input" id="order-date-filter" type="date" value="' + esc(filter.date) + '">' +
      '<input class="input" id="order-search" type="search" placeholder="搜索单号 / 桌台 / 备注" value="' + esc(filter.search) + '">' +
      '<button class="btn btn-ghost" id="order-filter-reset" type="button">重置</button>' +
    '</div></div>' +
    '<div class="card"><div class="table-wrap"><table><thead><tr><th>单号</th><th>类型</th><th>桌台</th><th>菜品</th><th>金额</th><th>状态</th><th>下单时间</th><th>操作</th></tr></thead><tbody>' +
      (orders.length ? orders.map(function (order) {
        return '<tr><td>' + esc(order.code) + '</td><td>' + (order.type === 'takeout' ? '外卖' : '堂食') + '</td><td>' + esc(order.tableName) + '</td><td>' + esc(order.itemCount) + ' 份</td><td class="right">' + money(order.totals.total) + '</td><td>' + statusBadge(order.status) + '</td><td>' + esc(fullTime(order.createdAt)) + '</td>' +
          '<td class="actions"><button class="btn btn-ghost btn-sm" data-detail="' + order.id + '" type="button">详情</button></td></tr>';
      }).join('') : '<tr><td colspan="8"><div class="empty"><div class="empty-title">没有符合条件的订单</div></div></td></tr>') +
    '</tbody></table></div></div>'
  );

  $('#order-status-filter').addEventListener('change', function (event) {
    state.orderFilter.status = event.target.value;
    renderOrdersPage();
  });
  $('#order-date-filter').addEventListener('change', function (event) {
    state.orderFilter.date = event.target.value;
    renderOrdersPage();
  });
  $('#order-search').addEventListener('input', function (event) {
    state.orderFilter.search = event.target.value;
    clearTimeout(window.__orderSearchTimer);
    window.__orderSearchTimer = setTimeout(renderOrdersPage, 250);
  });
  $('#order-filter-reset').addEventListener('click', function () {
    state.orderFilter = { status: 'all', date: '', search: '' };
    renderOrdersPage();
  });
  $$('[data-detail]').forEach(function (button) {
    button.addEventListener('click', function () { showOrderDetail(button.dataset.detail); });
  });
}

function orderDetailHtml(order) {
  const items = (order.items || []).map(function (item) {
    return '<tr><td>' + esc(item.name) + (item.note ? '<div class="small muted">' + esc(item.note) + '</div>' : '') + '</td>' +
      '<td class="right">' + esc(item.quantity) + '</td><td class="right">' + money(item.price) + '</td>' +
      '<td class="right">' + money(item.price * item.quantity) + '</td><td>' + esc(ITEM_STATUS_LABELS[item.status] || item.status) + '</td></tr>';
  }).join('');
  const totals = order.totals || calcTotalsLocal(order);
  return '<div class="table-wrap"><table class="detail-table"><tbody>' +
      '<tr><td>订单单号</td><td>' + esc(order.code) + '</td></tr>' +
      '<tr><td>类型</td><td>' + (order.type === 'takeout' ? '外卖' : '堂食') + '</td></tr>' +
      '<tr><td>桌台</td><td>' + esc(order.tableName) + '</td></tr>' +
      '<tr><td>人数</td><td>' + esc(order.customerCount) + '</td></tr>' +
      '<tr><td>下单时间</td><td>' + esc(fullTime(order.createdAt)) + '</td></tr>' +
      '<tr><td>服务员</td><td>' + esc(order.waiter || '-') + '</td></tr>' +
      (order.status === 'paid' ? '<tr><td>结账信息</td><td>' + esc(fullTime(order.paidAt)) + ' · ' + esc(PAYMENT_LABELS[order.paymentMethod] || '-') + ' · ' + esc(order.cashierName || '-') + '</td></tr>' : '') +
      (order.status === 'paid' && order.paymentMethod === 'cash' ? '<tr><td>收现 / 找零</td><td>' + money(order.paidAmount || 0) + ' / ' + money(order.change || 0) + '</td></tr>' : '') +
      (order.remark ? '<tr><td>备注</td><td>' + esc(order.remark) + '</td></tr>' : '') +
    '</tbody></table></div>' +
    '<h3 class="card-title" style="margin-top:18px">菜品明细</h3>' +
    '<div class="table-wrap"><table><thead><tr><th>菜品</th><th class="right">数量</th><th class="right">单价</th><th class="right">小计</th><th>状态</th></tr></thead><tbody>' + items + '</tbody></table></div>' +
    '<div class="cart-summary" style="margin-top:14px">' +
      '<div class="summary-line"><span>小计</span><span>' + money(totals.subtotal) + '</span></div>' +
      '<div class="summary-line"><span>优惠</span><span>-' + money(totals.discount) + '</span></div>' +
      '<div class="summary-line"><span>服务费 / 税费</span><span>' + money(totals.serviceFee + totals.tax) + '</span></div>' +
      '<div class="summary-line summary-total"><span>合计</span><span>' + money(totals.total) + '</span></div>' +
    '</div>';
}

async function showOrderDetail(id) {
  const result = await api('/api/orders/' + id);
  const order = result.order;
  const actions = [];
  const canServerPrint = state.can.manage || state.me.role === 'waiter' || state.me.role === 'cashier';
  if (canServerPrint) {
    actions.push('<button class="btn btn-ghost" data-server-print="kitchen" type="button">服务器重印后厨单</button>');
    if (order.status === 'paid') {
      actions.push('<button class="btn btn-ghost" data-server-print="receipt" type="button">服务器重印收银小票</button>');
    }
  }
  if (order.status === 'paid') actions.push('<button class="btn btn-ghost" data-print-modal="' + order.id + '" type="button">浏览器打印</button>');
  if (order.status === 'open' && (state.can.manage || state.me.role === 'waiter')) {
    actions.push('<button class="btn btn-danger" data-cancel-order="' + order.id + '" type="button">取消订单</button>');
  }
  const modal = showModal({
    title: '订单详情 · ' + order.code,
    content: orderDetailHtml(order) + (actions.length ? '<div class="row" style="margin-top:16px;justify-content:flex-end">' + actions.join('') + '</div>' : ''),
    confirmText: '关闭',
    onConfirm: function () {},
  });
  const printButton = modal.overlay.querySelector('[data-print-modal]');
  if (printButton) printButton.addEventListener('click', function () { printReceipt(order); });
  modal.overlay.querySelectorAll('[data-server-print]').forEach(function (button) {
    button.addEventListener('click', async function () {
      await printOnServer(order.id, button.dataset.serverPrint);
    });
  });
  const cancelButton = modal.overlay.querySelector('[data-cancel-order]');
  if (cancelButton) {
    cancelButton.addEventListener('click', async function () {
      const confirmed = await confirmDialog('确定取消订单 ' + order.code + ' 吗？此操作不可撤销。');
      if (!confirmed) return;
      try {
        await api('/api/orders/' + order.id + '/cancel', { method: 'POST' });
        toast('订单已取消', 'success');
        modal.close();
        renderOrdersPage();
      } catch (error) {
        toast(error.message, 'error');
      }
    });
  }
}

/* ---------- 菜品管理 ---------- */
async function renderDishesPage() {
  const [data, boot] = await Promise.all([api('/api/dishes?all=1'), api('/api/bootstrap')]);
  state.dishes = data.dishes || [];
  state.categories = boot.categories || [];
  const categoryChips = state.categories.map(function (category) {
    return '<button class="chip' + (state.dishManageCategory === category.id ? ' active' : '') + '" data-manage-category="' + category.id + '" type="button">' + esc(category.name) + '</button>';
  }).join('');
  const list = state.dishes.filter(function (dish) {
    return !state.dishManageCategory || dish.categoryId === state.dishManageCategory;
  });
  const categoryName = function (id) {
    const category = state.categories.find(function (item) { return item.id === id; });
    return category ? category.name : '-';
  };

  setPage(
    '<div class="page-head"><div><h1 class="page-title">菜品管理</h1><p class="page-desc">自定义菜品、价格、分类与上下架状态</p></div>' +
    '<div class="page-tools"><button class="btn btn-ghost" id="category-manage" type="button">分类管理</button>' +
    '<button class="btn btn-primary" id="add-dish" type="button">新增菜品</button></div></div>' +
    '<div class="card">' +
      '<div class="chip-row"><button class="chip' + (state.dishManageCategory === '' ? ' active' : '') + '" data-manage-category="" type="button">全部</button>' + categoryChips + '</div>' +
      '<div class="table-wrap"><table><thead><tr><th>菜品名称</th><th>分类</th><th>价格</th><th>辣度</th><th>描述</th><th>状态</th><th>操作</th></tr></thead><tbody>' +
        (list.length ? list.map(function (dish) {
          return '<tr><td><div class="dish-table-cell">' +
            (dish.image ? '<img class="dish-thumb" src="' + esc(dish.image) + '" alt="">' : '<div class="dish-thumb dish-thumb-empty">无图</div>') +
            '<strong>' + esc(dish.name) + '</strong></div></td><td>' + esc(categoryName(dish.categoryId)) + '</td><td>' + money(dish.price) + '</td><td>' + esc(dish.spicy || '-') + '</td><td>' + esc(dish.description || '-') + '</td>' +
            '<td>' + (dish.active !== false ? '<span class="badge badge-green">上架</span>' : '<span class="badge">下架</span>') + '</td>' +
            '<td class="actions"><button class="btn btn-ghost btn-sm" data-edit-dish="' + dish.id + '" type="button">编辑</button>' +
            '<button class="btn btn-ghost btn-sm" data-toggle-dish="' + dish.id + '" type="button">' + (dish.active !== false ? '下架' : '上架') + '</button>' +
            '<button class="btn btn-ghost btn-sm" data-delete-dish="' + dish.id + '" type="button">删除</button></td></tr>';
        }).join('') : '<tr><td colspan="7"><div class="empty">暂无菜品</div></td></tr>') +
      '</tbody></table></div>' +
    '</div>'
  );

  $$('[data-manage-category]').forEach(function (button) {
    button.addEventListener('click', function () {
      state.dishManageCategory = button.dataset.manageCategory;
      renderDishesPage();
    });
  });
  $('#add-dish').addEventListener('click', function () { openDishModal(null); });
  $('#category-manage').addEventListener('click', openCategoryModal);
  $$('[data-edit-dish]').forEach(function (button) {
    button.addEventListener('click', function () {
      const dish = state.dishes.find(function (item) { return item.id === button.dataset.editDish; });
      if (dish) openDishModal(dish);
    });
  });
  $$('[data-toggle-dish]').forEach(function (button) {
    button.addEventListener('click', async function () {
      const dish = state.dishes.find(function (item) { return item.id === button.dataset.toggleDish; });
      if (!dish) return;
      try {
        await api('/api/dishes/' + dish.id, { method: 'PUT', body: { active: dish.active === false } });
        toast(dish.active === false ? '已上架' : '已下架', 'success');
        await loadBootstrap();
        renderDishesPage();
      } catch (error) { toast(error.message, 'error'); }
    });
  });
  $$('[data-delete-dish]').forEach(function (button) {
    button.addEventListener('click', async function () {
      const dish = state.dishes.find(function (item) { return item.id === button.dataset.deleteDish; });
      if (!dish) return;
      const confirmed = await confirmDialog('确定删除菜品「' + dish.name + '」吗？历史订单中的菜品记录会保留。');
      if (!confirmed) return;
      try {
        await api('/api/dishes/' + dish.id, { method: 'DELETE' });
        toast('菜品已删除', 'success');
        await loadBootstrap();
        renderDishesPage();
      } catch (error) { toast(error.message, 'error'); }
    });
  });
}

function uploadDishImage(file) {
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
    return Promise.reject(new Error('只支持 JPG、PNG、WebP 或 GIF 图片'));
  }
  if (file.size > 2 * 1024 * 1024) {
    return Promise.reject(new Error('图片大小不能超过 2MB'));
  }
  return new Promise(function (resolve, reject) {
    const reader = new FileReader();
    reader.onload = async function () {
      try {
        const result = await api('/api/uploads', {
          method: 'POST',
          body: { dataUrl: reader.result },
        });
        resolve(result.url);
      } catch (error) {
        reject(error);
      }
    };
    reader.onerror = function () { reject(new Error('读取图片失败')); };
    reader.readAsDataURL(file);
  });
}

function openDishModal(dish) {
  const categories = state.categories.filter(function (item) { return item.active !== false; });
  const options = categories.map(function (category) {
    return '<option value="' + category.id + '"' + (dish && dish.categoryId === category.id ? ' selected' : '') + '>' + esc(category.name) + '</option>';
  }).join('');
  const content =
    '<form id="dish-form" class="form-grid">' +
      '<div class="form-group"><label class="form-label">菜品名称</label><input class="input" name="name" required value="' + esc(dish ? dish.name : '') + '"></div>' +
      '<div class="form-group"><label class="form-label">分类</label><select class="select" name="categoryId" required>' + options + '</select></div>' +
      '<div class="form-group"><label class="form-label">价格（元）</label><input class="input" name="price" type="number" min="0" step="0.01" required value="' + esc(dish ? dish.price : '') + '"></div>' +
      '<div class="form-group"><label class="form-label">辣度 / 标签</label><input class="input" name="spicy" placeholder="例如：微辣" value="' + esc(dish ? dish.spicy || '' : '') + '"></div>' +
      '<div class="form-group"><label class="form-label">排序（越小越靠前）</label><input class="input" name="sort" type="number" value="' + esc(dish ? dish.sort || 999 : 999) + '"></div>' +
      '<div class="form-group"><label class="form-label">状态</label><label class="checkbox-line"><input type="checkbox" name="active"' + (!dish || dish.active !== false ? ' checked' : '') + '> 上架销售</label></div>' +
      '<div class="form-group form-full"><label class="form-label">菜品图片</label>' +
        '<div class="row" style="align-items:flex-start">' +
          '<div id="dish-image-preview" class="dish-image-preview">' + (dish && dish.image ? '<img src="' + esc(dish.image) + '" alt="预览">' : '<span>暂无图片</span>') + '</div>' +
          '<div><input class="input" id="dish-image-file" type="file" accept="image/jpeg,image/png,image/webp,image/gif" style="padding:7px">' +
          '<button class="btn btn-ghost btn-sm" id="upload-dish-image" type="button" style="margin-top:7px">上传图片</button>' +
          '<div class="small muted" style="margin-top:5px">支持 JPG / PNG / WebP / GIF，最大 2MB</div></div>' +
        '</div>' +
        '<input type="hidden" name="image" value="' + esc(dish ? dish.image || '' : '') + '">' +
      '</div>' +
      '<div class="form-group form-full"><label class="form-label">描述</label><textarea class="textarea" name="description" placeholder="菜品简介">' + esc(dish ? dish.description || '' : '') + '</textarea></div>' +
    '</form>';

  const modal = showModal({
    title: dish ? '编辑菜品' : '新增菜品',
    content: content,
    onConfirm: async function (overlay) {
      const values = formValues(overlay);
      const checkbox = overlay.querySelector('input[name="active"]');
      const body = {
        name: values.name,
        categoryId: values.categoryId,
        price: values.price,
        spicy: values.spicy,
        sort: values.sort,
        description: values.description,
        image: values.image,
        active: checkbox ? checkbox.checked : true,
      };
      if (dish) await api('/api/dishes/' + dish.id, { method: 'PUT', body: body });
      else await api('/api/dishes', { method: 'POST', body: body });
      toast('菜品已保存', 'success');
      await loadBootstrap();
      renderDishesPage();
    },
  });

  const uploadButton = modal.overlay.querySelector('#upload-dish-image');
  uploadButton.addEventListener('click', async function () {
    const fileInput = modal.overlay.querySelector('#dish-image-file');
    if (!fileInput.files || !fileInput.files.length) {
      toast('请先选择图片文件', 'warning');
      return;
    }
    uploadButton.disabled = true;
    try {
      const url = await uploadDishImage(fileInput.files[0]);
      modal.overlay.querySelector('input[name="image"]').value = url;
      modal.overlay.querySelector('#dish-image-preview').innerHTML = '<img src="' + esc(url) + '" alt="预览">';
      toast('图片已上传，保存菜品后生效', 'success');
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      uploadButton.disabled = false;
    }
  });
}

function openCategoryModal() {
  const rows = state.categories.map(function (category) {
    return '<div class="row" style="margin-bottom:8px" data-category-row="' + category.id + '">' +
      '<input class="input" data-category-name value="' + esc(category.name) + '">' +
      '<input class="input" data-category-sort type="number" style="width:80px" value="' + esc(category.sort || 999) + '">' +
      '<label class="checkbox-line small"><input type="checkbox" data-category-active' + (category.active !== false ? ' checked' : '') + '> 启用</label>' +
      '</div>';
  }).join('');
  const content =
    '<div id="category-list">' + rows + '</div>' +
    '<div class="row" style="margin-top:14px"><input class="input" id="new-category-name" placeholder="新分类名称">' +
    '<button class="btn btn-ghost" id="add-category-row" type="button">添加一行</button></div>' +
    '<div class="login-hint" style="margin-top:14px">停用分类只影响新增菜品选择，历史菜品仍会保留。</div>';

  const modal = showModal({
    title: '分类管理',
    content: content,
    wide: true,
    onConfirm: async function (overlay) {
      for (const row of $$('[data-category-row]', overlay)) {
        const name = row.querySelector('[data-category-name]').value.trim();
        if (!name) continue;
        await api('/api/categories/' + row.dataset.categoryRow, {
          method: 'PUT',
          body: {
            name: name,
            sort: Number(row.querySelector('[data-category-sort]').value) || 999,
            active: row.querySelector('[data-category-active]').checked,
          },
        });
      }
      const newInput = $('#new-category-name', overlay);
      if (newInput && newInput.value.trim()) {
        await api('/api/categories', { method: 'POST', body: { name: newInput.value.trim(), sort: 999 } });
      }
      const addedRows = $$('[data-new-category]', overlay);
      for (const row of addedRows) {
        const name = row.querySelector('input').value.trim();
        if (name) await api('/api/categories', { method: 'POST', body: { name: name, sort: 999 } });
      }
      toast('分类已保存', 'success');
      await loadBootstrap();
      renderDishesPage();
    },
  });

  $('#add-category-row', modal.overlay).addEventListener('click', function () {
    const row = document.createElement('div');
    row.className = 'row';
    row.setAttribute('data-new-category', '');
    row.style.marginBottom = '8px';
    row.innerHTML = '<input class="input" placeholder="新分类名称">';
    $('#category-list', modal.overlay).appendChild(row);
  });
}

/* ---------- 桌台管理 ---------- */
async function renderTablesPage() {
  const data = await api('/api/orders?status=open');
  const counts = {};
  for (const order of data.orders || []) {
    counts[order.tableId] = (counts[order.tableId] || 0) + 1;
  }
  const cards = state.tables.map(function (table) {
    return '<div class="card">' +
      '<div class="spread"><strong style="font-size:18px">' + esc(table.name) + '</strong>' +
      '<span class="badge ' + (counts[table.id] ? 'badge-orange' : 'badge-green') + '">' + (counts[table.id] ? counts[table.id] + ' 单进行中' : '空闲') + '</span></div>' +
      '<div class="muted small" style="margin:10px 0 14px">' + esc(table.seats) + ' 人桌</div>' +
      '<div class="row"><button class="btn btn-ghost btn-sm" data-edit-table="' + table.id + '" type="button">编辑</button>' +
      '<button class="btn btn-ghost btn-sm" data-delete-table="' + table.id + '" type="button">删除</button></div>' +
      '</div>';
  }).join('');

  setPage(
    '<div class="page-head"><div><h1 class="page-title">桌台管理</h1><p class="page-desc">维护堂食桌台名称与座位数</p></div>' +
    '<button class="btn btn-primary" id="add-table" type="button">新增桌台</button></div>' +
    '<div class="grid-3">' + (cards || '<div class="card empty">暂无桌台</div>') + '</div>'
  );

  $('#add-table').addEventListener('click', function () { openTableModal(null); });
  $$('[data-edit-table]').forEach(function (button) {
    button.addEventListener('click', function () {
      const table = state.tables.find(function (item) { return item.id === button.dataset.editTable; });
      if (table) openTableModal(table);
    });
  });
  $$('[data-delete-table]').forEach(function (button) {
    button.addEventListener('click', async function () {
      const table = state.tables.find(function (item) { return item.id === button.dataset.deleteTable; });
      if (!table) return;
      const confirmed = await confirmDialog('确定删除桌台「' + table.name + '」吗？');
      if (!confirmed) return;
      try {
        await api('/api/tables/' + table.id, { method: 'DELETE' });
        toast('桌台已删除', 'success');
        await loadBootstrap();
        renderTablesPage();
      } catch (error) { toast(error.message, 'error'); }
    });
  });
}

function openTableModal(table) {
  const content =
    '<form id="table-form">' +
      '<div class="form-group"><label class="form-label">桌台名称</label><input class="input" name="name" required value="' + esc(table ? table.name : '') + '" placeholder="例如：A11 或 包间1"></div>' +
      '<div class="form-group"><label class="form-label">座位数</label><input class="input" name="seats" type="number" min="1" max="99" value="' + esc(table ? table.seats : 4) + '"></div>' +
    '</form>';
  showModal({
    title: table ? '编辑桌台' : '新增桌台',
    content: content,
    onConfirm: async function (modal) {
      const values = formValues(modal);
      if (table) await api('/api/tables/' + table.id, { method: 'PUT', body: values });
      else await api('/api/tables', { method: 'POST', body: values });
      toast('桌台已保存', 'success');
      await loadBootstrap();
      renderTablesPage();
    },
  });
}

/* ---------- 用户管理 ---------- */
async function renderUsersPage() {
  const data = await api('/api/users');
  state.users = data.users || [];
  setPage(
    '<div class="page-head"><div><h1 class="page-title">用户管理</h1><p class="page-desc">创建登录账号并分配操作角色</p></div>' +
    '<div class="row"><button class="btn btn-primary" id="add-user" type="button">新增账号</button>' +
    '<button class="btn btn-ghost" id="add-customer" type="button">新增顾客账号</button></div></div>' +
    '<div class="card"><div class="table-wrap"><table><thead><tr><th>账号</th><th>姓名</th><th>角色</th><th>状态</th><th>创建时间</th><th>操作</th></tr></thead><tbody>' +
      state.users.map(function (user) {
        return '<tr><td>' + esc(user.username) + '</td><td>' + esc(user.name) + '</td><td>' + esc(ROLE_LABELS[user.role] || user.role) + '</td>' +
          '<td>' + (user.active ? '<span class="badge badge-green">正常</span>' : '<span class="badge badge-red">已停用</span>') + '</td>' +
          '<td>' + esc(fullTime(user.createdAt)) + '</td>' +
          '<td class="actions"><button class="btn btn-ghost btn-sm" data-edit-user="' + user.id + '" type="button">编辑</button>' +
          '<button class="btn btn-ghost btn-sm" data-reset-user="' + user.id + '" type="button">重置密码</button>' +
          '<button class="btn btn-ghost btn-sm" data-delete-user="' + user.id + '" type="button">' + (user.active ? '停用' : '启用') + '</button></td></tr>';
      }).join('') +
    '</tbody></table></div></div>' +
    '<div class="login-hint" style="margin-top:16px">角色说明：管理员拥有全部权限；服务员负责点菜；厨房负责出品；收银员负责结账和报表；顾客只能在顾客端点菜、查看自己的订单和加菜，可创建多个顾客账号。新账号与重置后的密码均为 123456，首次登录会要求修改。</div>'
  );

  $('#add-user').addEventListener('click', function () { openUserModal(null); });
  $('#add-customer').addEventListener('click', function () { openUserModal(null, 'customer'); });
  $$('[data-edit-user]').forEach(function (button) {
    button.addEventListener('click', function () {
      const user = state.users.find(function (item) { return item.id === button.dataset.editUser; });
      if (user) openUserModal(user);
    });
  });
  $$('[data-reset-user]').forEach(function (button) {
    button.addEventListener('click', async function () {
      const user = state.users.find(function (item) { return item.id === button.dataset.resetUser; });
      if (!user) return;
      const confirmed = await confirmDialog('确定将账号「' + user.username + '」的密码重置为 123456 吗？');
      if (!confirmed) return;
      try {
        const result = await api('/api/users/' + user.id + '/reset-password', { method: 'POST' });
        toast(result.message || '密码已重置', 'success');
      } catch (error) { toast(error.message, 'error'); }
    });
  });
  $$('[data-delete-user]').forEach(function (button) {
    button.addEventListener('click', async function () {
      const user = state.users.find(function (item) { return item.id === button.dataset.deleteUser; });
      if (!user) return;
      const confirmed = await confirmDialog('确定' + (user.active ? '停用' : '启用') + '账号「' + user.username + '」吗？');
      if (!confirmed) return;
      try {
        await api('/api/users/' + user.id, { method: 'PUT', body: { active: !user.active } });
        toast('账号状态已更新', 'success');
        renderUsersPage();
      } catch (error) { toast(error.message, 'error'); }
    });
  });
}

function openUserModal(user, presetRole) {
  const selectedRole = presetRole || (user ? user.role : 'waiter');
  const roleOptions = ROLE_OPTIONS.map(function (key) {
    return '<option value="' + key + '"' + (selectedRole === key ? ' selected' : '') + '>' + ROLE_LABELS[key] + '</option>';
  }).join('');
  const content =
    '<form id="user-form" class="form-grid">' +
      '<div class="form-group"><label class="form-label">登录账号</label><input class="input" name="username" required value="' + esc(user ? user.username : '') + '"></div>' +
      '<div class="form-group"><label class="form-label">姓名</label><input class="input" name="name" required value="' + esc(user ? user.name : '') + '"></div>' +
      '<div class="form-group"><label class="form-label">角色</label><select class="select" name="role">' + roleOptions + '</select></div>' +
      '<div class="form-group"><label class="form-label">' + (user ? '新密码（留空不改）' : '初始密码') + '</label><input class="input" name="password" type="password" minlength="6" placeholder="' + (user ? '不修改请留空' : '默认 123456') + '"></div>' +
      '<div class="form-group form-full"><label class="checkbox-line"><input type="checkbox" name="active"' + (!user || user.active ? ' checked' : '') + '> 账号可用</label></div>' +
    '</form>';
  showModal({
    title: user ? '编辑账号' : (presetRole === 'customer' ? '新增顾客账号' : '新增账号'),
    content: content,
    onConfirm: async function (modal) {
      const values = formValues(modal);
      const checkbox = modal.querySelector('input[name="active"]');
      values.active = checkbox ? checkbox.checked : true;
      if (user) await api('/api/users/' + user.id, { method: 'PUT', body: values });
      else await api('/api/users', { method: 'POST', body: values });
      toast('账号已保存', 'success');
      await loadBootstrap();
      renderUsersPage();
    },
  });
}

/* ---------- 营业报表 ---------- */
async function renderReportsPage() {
  const date = state.reportDate || today();
  const [summaryResult, dailyResult] = await Promise.all([
    api('/api/reports/summary?date=' + encodeURIComponent(date)),
    api('/api/reports/daily?days=7'),
  ]);
  const summary = summaryResult;
  const daily = dailyResult.data || [];
  const maxRevenue = daily.reduce(function (max, item) { return Math.max(max, item.revenue); }, 0);
  const chart = daily.map(function (item) {
    const height = maxRevenue ? Math.max(2, (item.revenue / maxRevenue) * 100) : 2;
    return '<div class="chart-col"><div class="chart-value">' + (item.revenue ? money(item.revenue) : '') + '</div>' +
      '<div class="chart-bar-wrap"><div class="chart-bar" style="height:' + height.toFixed(1) + '%"></div></div>' +
      '<div class="chart-label">' + esc(item.date.slice(5)) + '</div></div>';
  }).join('');
  const top = (summary.topDishes || []).map(function (item, index) {
    return '<tr><td>' + (index + 1) + '</td><td>' + esc(item.name) + '</td><td class="right">' + esc(item.quantity) + '</td><td class="right">' + money(item.revenue) + '</td></tr>';
  }).join('');

  setPage(
    '<div class="page-head"><div><h1 class="page-title">营业报表</h1><p class="page-desc">按结账时间统计收入与热门菜品</p></div>' +
    '<input class="input" id="report-date" type="date" value="' + esc(date) + '" style="width:auto"></div>' +
    '<div class="stat-grid">' +
      statCard('当日营业额', money(summary.revenue), esc(date), '¥') +
      statCard('结账订单', String(summary.orderCount), '笔', '#') +
      statCard('客单价', money(summary.avgOrder), '平均每单', '均') +
      statCard('未结账', String(summary.openOrderCount), '笔', '单') +
    '</div>' +
    '<div class="grid-2">' +
      '<section class="card"><h2 class="card-title">近 7 日营业额</h2><div class="chart">' + chart + '</div></section>' +
      '<section class="card"><h2 class="card-title">当日热销菜品</h2>' +
        (top ? '<div class="table-wrap"><table><thead><tr><th>#</th><th>菜品</th><th class="right">数量</th><th class="right">销售额</th></tr></thead><tbody>' + top + '</tbody></table></div>' : '<div class="empty">当日暂无销售数据</div>') +
      '</section>' +
    '</div>'
  );

  $('#report-date').addEventListener('change', function (event) {
    state.reportDate = event.target.value;
    renderReportsPage();
  });
}

/* ---------- 系统设置 ---------- */
async function renderSettingsPage() {
  const settings = state.settings;
  const print = settings.print || {};
  const printMode = print.enabled === false ? 'off' : (print.mode === 'network' ? 'network' : 'windows');
  setPage(
    '<div class="page-head"><div><h1 class="page-title">系统设置</h1><p class="page-desc">店铺信息、费率、小票与打印机</p></div></div>' +
    '<form id="settings-form" class="card" style="max-width:760px">' +
      '<h2 class="card-title">基本信息</h2>' +
      '<div class="form-group"><label class="form-label">店铺名称</label><input class="input" name="restaurantName" required value="' + esc(settings.restaurantName || '') + '"></div>' +
      '<div class="form-grid">' +
        '<div class="form-group"><label class="form-label">服务费（%）</label><input class="input" name="serviceRate" type="number" min="0" max="100" step="0.01" value="' + esc(settings.serviceRate || 0) + '"></div>' +
        '<div class="form-group"><label class="form-label">税费（%）</label><input class="input" name="taxRate" type="number" min="0" max="100" step="0.01" value="' + esc(settings.taxRate || 0) + '"></div>' +
      '</div>' +
      '<div class="form-group"><label class="form-label">小票页脚</label><input class="input" name="receiptFooter" value="' + esc(settings.receiptFooter || '') + '"></div>' +
      '<div class="form-group"><label class="form-label">货币符号</label><input class="input" name="currency" value="' + esc(settings.currency || '¥') + '" maxlength="4"></div>' +

      '<div class="line" style="margin:20px 0"></div>' +
      '<h2 class="card-title">小票打印</h2>' +
      '<div class="login-hint" style="margin-bottom:14px">打印由服务器电脑执行，手机下单 / 结账也会自动触发。服务器电脑需保持开机并连接打印机。</div>' +
      '<div class="form-group"><label class="form-label">打印方式</label>' +
        '<select class="input" id="print-mode">' +
          '<option value="off"' + (printMode === 'off' ? ' selected' : '') + '>不启用自动打印</option>' +
          '<option value="windows"' + (printMode === 'windows' ? ' selected' : '') + '>Windows 打印机（本机 / 共享）</option>' +
          '<option value="network"' + (printMode === 'network' ? ' selected' : '') + '>网口小票机（ESC/POS，IP:9100）</option>' +
        '</select></div>' +
      '<div id="print-windows-fields">' +
        '<div class="form-group"><label class="form-label">打印机名称（留空使用系统默认打印机）</label>' +
          '<div class="row"><input class="input" id="printer-name" style="flex:1" value="' + esc(print.printerName || '') + '" placeholder="例如：EPSON TM-T82">' +
          '<button class="btn btn-ghost btn-sm" id="load-printers" type="button">读取打印机列表</button></div>' +
          '<div id="printer-options" class="row" style="flex-wrap:wrap;margin-top:8px"></div>' +
        '</div>' +
      '</div>' +
      '<div id="print-network-fields">' +
        '<div class="form-grid">' +
          '<div class="form-group"><label class="form-label">打印机 IP</label><input class="input" id="printer-host" value="' + esc(print.host || '') + '" placeholder="例如：192.168.1.50"></div>' +
          '<div class="form-group"><label class="form-label">端口</label><input class="input" id="printer-port" type="number" min="1" max="65535" value="' + esc(print.port || 9100) + '"></div>' +
        '</div>' +
      '</div>' +
      '<div class="form-grid">' +
        '<div class="form-group"><label class="form-label">小票纸宽</label>' +
          '<select class="input" id="paper-width">' +
            '<option value="80"' + (Number(print.paperWidth) !== 58 ? ' selected' : '') + '>80mm</option>' +
            '<option value="58"' + (Number(print.paperWidth) === 58 ? ' selected' : '') + '>58mm</option>' +
          '</select></div>' +
        '<div class="form-group"><label class="form-label">打印份数</label><input class="input" id="print-copies" type="number" min="1" max="5" value="' + esc(print.copies || 1) + '"></div>' +
      '</div>' +
      '<div class="form-group"><label class="checkbox-line"><input type="checkbox" id="auto-order"' + (print.autoOnOrder !== false ? ' checked' : '') + '> 下单后自动打印后厨出品单</label></div>' +
      '<div class="form-group"><label class="checkbox-line"><input type="checkbox" id="auto-add"' + (print.autoOnAddItems ? ' checked' : '') + '> 加菜后自动打印后厨加菜单</label></div>' +
      '<div class="form-group"><label class="checkbox-line"><input type="checkbox" id="auto-checkout"' + (print.autoOnCheckout !== false ? ' checked' : '') + '> 结账后自动打印收银小票</label></div>' +

      '<div class="row" style="flex-wrap:wrap">' +
        '<button class="btn btn-primary" type="submit">保存设置</button>' +
        '<button class="btn btn-ghost" id="test-kitchen" type="button">测试打印后厨单</button>' +
        '<button class="btn btn-ghost" id="test-receipt" type="button">测试打印收银小票</button>' +
        '<button class="btn btn-ghost" id="refresh-print-status" type="button">刷新打印状态</button>' +
        '<button class="btn btn-ghost" id="backup-data" type="button">立即备份数据</button>' +
      '</div>' +
      '<div id="print-status" class="login-hint" style="margin-top:14px"></div>' +
    '</form>' +
    '<div class="login-hint" style="max-width:760px;margin-top:16px">数据保存在服务器电脑的 data/database.json 文件中。服务启动时会自动保留最近 10 份备份，也可以点击上方按钮手动备份。</div>'
  );

  function updatePrintFields() {
    const mode = $('#print-mode').value;
    $('#print-windows-fields').style.display = mode === 'windows' ? '' : 'none';
    $('#print-network-fields').style.display = mode === 'network' ? '' : 'none';
  }
  $('#print-mode').addEventListener('change', updatePrintFields);
  updatePrintFields();

  $('#load-printers').addEventListener('click', async function () {
    try {
      const result = await api('/api/print/printers');
      const box = $('#printer-options');
      const printers = result.printers || [];
      box.innerHTML = printers.length
        ? printers.map(function (name) { return '<button class="btn btn-ghost btn-sm" type="button" data-printer="' + esc(name) + '">' + esc(name) + '</button>'; }).join('')
        : '<span class="muted">' + esc(result.note || '未找到打印机') + '</span>';
      $$('[data-printer]').forEach(function (button) {
        button.addEventListener('click', function () {
          $('#printer-name').value = button.dataset.printer;
          toast('已选择打印机：' + button.dataset.printer, 'success');
        });
      });
    } catch (error) { toast(error.message, 'error'); }
  });

  $('#settings-form').addEventListener('submit', async function (event) {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const values = formValues(event.currentTarget);
      const mode = $('#print-mode').value;
      values.print = {
        enabled: mode !== 'off',
        mode: mode === 'network' ? 'network' : 'windows',
        printerName: $('#printer-name').value.trim(),
        host: $('#printer-host').value.trim(),
        port: Number($('#printer-port').value) || 9100,
        paperWidth: Number($('#paper-width').value),
        copies: Number($('#print-copies').value) || 1,
        autoOnOrder: $('#auto-order').checked,
        autoOnAddItems: $('#auto-add').checked,
        autoOnCheckout: $('#auto-checkout').checked,
      };
      await api('/api/settings', { method: 'PUT', body: values });
      await loadBootstrap();
      toast('设置已保存', 'success');
      renderApp();
    } catch (error) {
      toast(error.message, 'error');
      button.disabled = false;
    }
  });

  async function testPrint(kind) {
    try {
      const result = await api('/api/print/test', { method: 'POST', body: { kind: kind } });
      toast('测试小票已发送' + (result.output ? '：' + result.output : ''), 'success');
      await refreshPrintStatus();
    } catch (error) { toast(error.message, 'error'); }
  }
  $('#test-kitchen').addEventListener('click', function () { testPrint('kitchen'); });
  $('#test-receipt').addEventListener('click', function () { testPrint('receipt'); });

  async function refreshPrintStatus() {
    try {
      const result = await api('/api/print/status');
      const settings = result.settings || {};
      const last = result.lastResult;
      $('#print-status').innerHTML =
        '当前方式：' + esc(settings.enabled ? (settings.mode === 'network' ? '网口小票机' : 'Windows 打印机') : '未启用') +
        '　等待队列：' + esc(result.pending) +
        (last ? '<br>最近一次：' + esc(last.title) + ' · ' + (last.ok ? '成功' : '失败') + ' · ' + esc(last.at) + (last.detail ? '<br>' + esc(last.detail) : '') : '');
    } catch (error) { toast(error.message, 'error'); }
  }
  $('#refresh-print-status').addEventListener('click', refreshPrintStatus);
  refreshPrintStatus();

  $('#backup-data').addEventListener('click', async function () {
    try {
      const result = await api('/api/admin/backup', { method: 'POST' });
      toast('备份完成：' + result.filename, 'success');
    } catch (error) { toast(error.message, 'error'); }
  });
}

/* ---------- 小票打印 ---------- */
async function printOnServer(orderId, kind) {
  try {
    const result = await api('/api/print/orders/' + orderId, { method: 'POST', body: { kind: kind } });
    toast('已发送到服务器打印机' + (result.output ? '：' + result.output : ''), 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

function printReceipt(order) {
  const totals = order.totals || calcTotalsLocal(order);
  const items = (order.items || []).filter(function (item) { return item.status !== 'cancelled'; }).map(function (item) {
    return '<tr><td style="text-align:left">' + esc(item.name) + '</td><td style="text-align:center">' + esc(item.quantity) + '</td><td style="text-align:right">' + money(item.price * item.quantity) + '</td></tr>';
  }).join('');
  const settings = state.settings || {};
  const win = window.open('', '_blank', 'width=420,height=760');
  if (!win) {
    toast('请允许浏览器弹出窗口后重试', 'error');
    return;
  }
  win.document.open();
  win.document.write(
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>收银小票</title>' +
    '<style>' +
      'body{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;margin:0;padding:16px;color:#111;width:80mm;}' +
      'h1{font-size:18px;text-align:center;margin:0 0 4px;}p{margin:3px 0;font-size:12px;}.center{text-align:center;}' +
      'table{width:100%;border-collapse:collapse;font-size:12px;margin-top:10px;}td{padding:3px 0;}' +
      '.line{border-top:1px dashed #555;margin:8px 0;}.total{font-size:15px;font-weight:700;}' +
      '@media print{body{padding:0;}button{display:none;}}' +
    '</style></head><body>' +
      '<div class="center"><h1>' + esc(settings.restaurantName || '点菜系统') + '</h1><p>收银小票</p></div>' +
      '<div class="line"></div>' +
      '<p>单号：' + esc(order.code) + '</p>' +
      '<p>桌台：' + esc(order.tableName) + '　人数：' + esc(order.customerCount) + '</p>' +
      '<p>时间：' + esc(fullTime(order.paidAt || order.createdAt)) + '</p>' +
      '<p>收银：' + esc(order.cashierName || state.me.name || '') + '</p>' +
      '<div class="line"></div>' +
      '<table><thead><tr><th style="text-align:left">菜品</th><th style="text-align:center">数量</th><th style="text-align:right">金额</th></tr></thead><tbody>' + items + '</tbody></table>' +
      '<div class="line"></div>' +
      '<p>合计：' + money(totals.subtotal) + '</p>' +
      '<p>优惠：-' + money(totals.discount) + '</p>' +
      (totals.serviceFee ? '<p>服务费：' + money(totals.serviceFee) + '</p>' : '') +
      (totals.tax ? '<p>税费：' + money(totals.tax) + '</p>' : '') +
      '<p class="total">实收：' + money(totals.total) + '</p>' +
      '<p>方式：' + esc(PAYMENT_LABELS[order.paymentMethod] || order.paymentMethod || '-') + '</p>' +
      (order.paymentMethod === 'cash' ? '<p>收现：' + money(order.paidAmount || 0) + '　找零：' + money(order.change || 0) + '</p>' : '') +
      '<div class="line"></div>' +
      '<p class="center">' + esc(settings.receiptFooter || '谢谢惠顾') + '</p>' +
      '<div class="center" style="margin-top:16px"><button onclick="window.print()">打印</button></div>' +
    '</body></html>'
  );
  win.document.close();
  win.focus();
  setTimeout(function () { win.print(); }, 400);
}

document.addEventListener('DOMContentLoaded', init);
