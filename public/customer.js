'use strict';

const state = {
  me: null,
  settings: {},
  categories: [],
  dishes: [],
  tables: [],
  orders: [],
  page: 'order',
  cart: [],
  orderedItems: [],
  activeTableId: '',
  activeOrderId: '',
  orderType: 'dinein',
  customerCount: 1,
  dishCategory: '',
  remark: '',
  orderStatusFilter: 'all',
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
  return (state.settings.currency || '¥') + (Number(value) || 0).toFixed(2);
}

function shortTime(value) {
  if (!value) return '-';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function fullTime(value) {
  if (!value) return '-';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleString('zh-CN', { hour12: false });
}

function toast(message, type) {
  const root = $('#toast-root');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast ' + (type || '');
  el.textContent = message;
  root.appendChild(el);
  setTimeout(function () { el.remove(); }, 2600);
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
      showLogin();
    }
    throw new Error(data.error || ('请求失败（' + response.status + '）'));
  }
  return data;
}

function formValues(modal) {
  const values = {};
  const form = modal.querySelector('form');
  if (!form) return values;
  const finder = new FormData(form);
  finder.forEach(function (value, key) {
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
      '<div class="modal-head"><div class="modal-title">' + esc(options.title || '提示') + '</div>' +
      (force ? '' : '<button class="modal-close" data-close type="button">×</button>') + '</div>' +
      '<div class="modal-body">' + (options.content || '') + '</div>' +
      '<div class="modal-foot">' +
        (force ? '' : '<button class="btn btn-ghost" data-cancel type="button">取消</button>') +
        '<button class="btn btn-primary" data-confirm type="button">' + esc(options.confirmText || '确定') + '</button>' +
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
  if (!force) overlay.addEventListener('click', function (event) { if (event.target === overlay) close(true); });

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
  return { overlay: overlay, close: function () { close(false); } };
}

function openPasswordModal(force) {
  const content =
    '<form id="customer-password-form">' +
      '<div class="form-group"><label class="form-label">当前密码</label><input class="input" name="oldPassword" type="password" required></div>' +
      '<div class="form-group"><label class="form-label">新密码（至少 6 位）</label><input class="input" name="newPassword" type="password" minlength="6" required></div>' +
      '<div class="form-group"><label class="form-label">确认新密码</label><input class="input" name="confirmPassword" type="password" minlength="6" required></div>' +
      (force ? '<div class="login-hint">首次登录请先修改默认密码，保护你的订单。</div>' : '') +
    '</form>';
  showModal({
    title: force ? '首次登录请修改密码' : '修改密码',
    content: content,
    confirmText: '确认修改',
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
    },
  });
}

async function init() {
  try {
    const result = await api('/api/auth/me');
    if (result.user.role !== 'customer') {
      await api('/api/auth/logout', { method: 'POST' });
      showLogin('请使用顾客账号登录。当前账号已退出。');
      return;
    }
    state.me = result.user;
    await loadBootstrap();
    renderApp();
    if (state.me.mustChangePassword) openPasswordModal(true);
  } catch (error) {
    showLogin();
  }
}

function showLogin(message) {
  $('#app').innerHTML =
    '<div class="login-page">' +
      '<div class="login-card">' +
        '<div class="login-logo">菜</div>' +
        '<h1 class="login-title">顾客点菜</h1>' +
        '<p class="login-subtitle">选择桌台，开始点菜</p>' +
        '<form id="customer-login-form">' +
          '<div class="form-group"><label class="form-label">顾客账号</label><input class="input" id="customer-username" autocomplete="username" required placeholder="请输入顾客账号"></div>' +
          '<div class="form-group"><label class="form-label">密码</label><input class="input" id="customer-password" type="password" autocomplete="current-password" required placeholder="请输入密码"></div>' +
          '<button class="btn btn-primary btn-lg btn-block" type="submit">登录点菜</button>' +
        '</form>' +
        '<div class="login-hint">' + esc(message || '管理员可在后台“用户管理”中创建顾客账号。初始顾客账号：customer，密码：123456。') + '</div>' +
      '</div>' +
    '</div>';

  $('#customer-login-form').addEventListener('submit', async function (event) {
    event.preventDefault();
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      const result = await api('/api/auth/login', {
        method: 'POST',
        body: {
          username: $('#customer-username').value,
          password: $('#customer-password').value,
        },
      });
      if (result.user.role !== 'customer') {
        await api('/api/auth/logout', { method: 'POST' });
        throw new Error('请使用顾客账号登录');
      }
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

async function loadBootstrap() {
  const data = await api('/api/bootstrap');
  state.settings = data.settings || {};
  state.categories = data.categories || [];
  state.dishes = data.dishes || [];
  state.tables = data.tables || [];
  state.me = data.user;
}

async function loadOrders() {
  const result = await api('/api/orders?status=all');
  state.orders = result.orders || [];
}

function renderApp() {
  const app = $('#app');
  app.innerHTML =
    '<div class="customer-app">' +
      '<header class="customer-header">' +
        '<div class="customer-header-top">' +
          '<div><div class="shop-name">' + esc(state.settings.restaurantName || '顾客点菜') + '</div>' +
          '<div class="shop-sub">选择桌台，点菜与加菜</div></div>' +
          '<div><span class="user-chip">' + esc(state.me.name || state.me.username) + '</span>' +
          '<button class="logout-link" id="customer-logout" type="button">退出</button></div>' +
        '</div>' +
        '<div class="tabs">' +
          '<button class="tab' + (state.page === 'order' ? ' active' : '') + '" data-page="order" type="button">点菜</button>' +
          '<button class="tab' + (state.page === 'orders' ? ' active' : '') + '" data-page="orders" type="button">我的订单</button>' +
        '</div>' +
      '</header>' +
      '<main id="customer-page" class="customer-page"></main>' +
      '<div id="cart-bar"></div>' +
    '</div>';

  $$('.tab').forEach(function (button) {
    button.addEventListener('click', function () {
      state.page = button.dataset.page;
      renderApp();
    });
  });
  $('#customer-logout').addEventListener('click', async function () {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (error) { /* ignore */ }
    state.me = null;
    showLogin();
  });
  renderPage();
}

async function renderPage() {
  const page = $('#customer-page');
  if (!page) return;
  page.innerHTML = '<div class="empty">加载中...</div>';
  try {
    if (state.page === 'orders') await renderOrdersPage();
    else await renderOrderPage();
  } catch (error) {
    page.innerHTML = '<div class="empty"><div class="empty-title">加载失败</div><div>' + esc(error.message) + '</div></div>';
  }
}

async function renderOrderPage() {
  const data = await api('/api/bootstrap');
  state.categories = data.categories || [];
  state.dishes = data.dishes || [];
  state.tables = data.tables || [];

  const tableOptions = state.tables.map(function (table) {
    return '<option value="' + table.id + '"' + (state.activeTableId === table.id ? ' selected' : '') + '>' + esc(table.name) + '（' + esc(table.seats) + '人）</option>';
  }).join('');
  const chips = state.categories.map(function (category) {
    return '<button class="chip' + (state.dishCategory === category.id ? ' active' : '') + '" data-category="' + category.id + '" type="button">' + esc(category.name) + '</button>';
  }).join('');

  $('#customer-page').innerHTML =
    '<div class="toolbar">' +
      '<select class="select" id="customer-order-type"><option value="dinein"' + (state.orderType === 'dinein' ? ' selected' : '') + '>堂食</option><option value="takeout"' + (state.orderType === 'takeout' ? ' selected' : '') + '>外卖</option></select>' +
      '<select class="select" id="customer-table"' + (state.orderType === 'takeout' ? ' disabled' : '') + '><option value="">选择桌台</option>' + tableOptions + '</select>' +
      '<input class="input" id="customer-count" type="number" min="1" max="99" value="' + esc(state.customerCount) + '" title="人数">' +
      '<input class="input search" id="customer-search" type="search" placeholder="搜索菜品">' +
      '<button class="btn btn-ghost btn-sm" id="customer-refresh" type="button">刷新菜品</button>' +
    '</div>' +
    '<div id="ordered-panel"></div>' +
    '<div class="chip-row"><button class="chip' + (state.dishCategory === '' ? ' active' : '') + '" data-category="" type="button">全部</button>' + chips + '</div>' +
    '<div id="customer-dish-grid" class="dish-grid"></div>';

  $('#customer-order-type').addEventListener('change', function (event) {
    state.orderType = event.target.value;
    if (state.orderType === 'takeout') state.activeTableId = '';
    resetAddingState();
    renderOrderPage();
  });
  $('#customer-table').addEventListener('change', function (event) {
    if (event.target.value) selectTable(event.target.value);
  });
  $('#customer-count').addEventListener('change', function (event) {
    state.customerCount = Math.max(1, Number(event.target.value) || 1);
    event.target.value = state.customerCount;
  });
  $('#customer-search').addEventListener('input', renderDishGrid);
  $('#customer-refresh').addEventListener('click', renderOrderPage);
  $$('[data-category]', $('#customer-page')).forEach(function (button) {
    button.addEventListener('click', function () {
      state.dishCategory = button.dataset.category;
      renderOrderPage();
    });
  });

  renderOrderedPanel();
  renderDishGrid();
  renderCartBar();
}

function renderDishGrid() {
  const grid = $('#customer-dish-grid');
  if (!grid) return;
  const searchInput = $('#customer-search');
  const keyword = searchInput ? searchInput.value.trim().toLowerCase() : '';
  const list = state.dishes.filter(function (dish) {
    const matchCategory = !state.dishCategory || dish.categoryId === state.dishCategory;
    const text = (dish.name + ' ' + (dish.description || '') + ' ' + (dish.spicy || '')).toLowerCase();
    return matchCategory && (!keyword || text.toLowerCase().indexOf(keyword) !== -1);
  });
  if (!list.length) {
    grid.innerHTML = '<div class="empty" style="grid-column:1/-1"><div class="empty-title">暂无菜品</div></div>';
    return;
  }
  grid.innerHTML = list.map(function (dish) {
    return '<div class="dish-card">' +
      (dish.image ? '<img class="dish-image" src="' + esc(dish.image) + '" alt="' + esc(dish.name) + '">' : '<div class="dish-image dish-image-empty">暂无图片</div>') +
      '<div class="dish-body">' +
        '<div class="dish-name">' + esc(dish.name) + '</div>' +
        '<div class="dish-desc">' + esc(dish.description || '暂无描述') + '</div>' +
        '<div class="dish-bottom"><div><span class="dish-price">' + money(dish.price) + '</span>' +
        (dish.spicy ? '<span class="dish-spicy">' + esc(dish.spicy) + '</span>' : '') +
        '</div><button class="btn btn-primary btn-sm add-dish" data-id="' + dish.id + '" type="button">添加</button></div>' +
      '</div>' +
    '</div>';
  }).join('');
  $$('.add-dish', grid).forEach(function (button) {
    button.addEventListener('click', function () { addToCart(button.dataset.id); });
  });
}

function addToCart(dishId) {
  const dish = state.dishes.find(function (item) { return item.id === dishId; });
  if (!dish) return;
  const existing = state.cart.find(function (item) { return item.dishId === dishId && !item.note; });
  if (existing) existing.quantity += 1;
  else state.cart.push({ dishId: dish.id, name: dish.name, price: dish.price, quantity: 1, note: '' });
  renderCartBar();
}

function orderItemsForDisplay(order) {
  return (order.items || [])
    .filter(function (item) { return item.status !== 'cancelled'; })
    .map(function (item) {
      return { dishId: item.dishId, name: item.name, price: item.price, quantity: item.quantity, note: item.note || '' };
    });
}

// 已下单菜品只读展示，购物车只放本次新增菜品，避免重复提交、重复计费
function resetAddingState() {
  state.activeOrderId = '';
  state.orderedItems = [];
  state.cart = [];
  state.customerCount = 1;
  state.remark = '';
}

function enterContinueOrder(order) {
  if (!order) return;
  state.activeOrderId = order.id;
  state.orderType = order.type === 'takeout' ? 'takeout' : 'dinein';
  state.activeTableId = order.tableId || '';
  state.customerCount = order.customerCount || 1;
  state.remark = order.remark || '';
  state.orderedItems = orderItemsForDisplay(order);
  state.cart = [];
}

function orderedItemsHtml(title) {
  if (!state.orderedItems.length) return '';
  const rows = state.orderedItems.map(function (item) {
    return '<div class="ordered-item"><span>' + esc(item.name) + (item.note ? '<span class="ordered-note">（' + esc(item.note) + '）</span>' : '') + ' × ' + esc(item.quantity) + '</span>' +
      '<span>' + money(item.price * item.quantity) + '</span></div>';
  }).join('');
  return '<div class="ordered-block"><div class="ordered-title">' + esc(title || '已下单菜品') + '</div>' + rows + '</div>';
}

function renderOrderedPanel() {
  const panel = $('#ordered-panel');
  if (!panel) return;
  panel.innerHTML = state.activeOrderId ? orderedItemsHtml('已下单菜品 · 当前订单（只读）') : '';
}

async function selectTable(tableId) {
  state.activeTableId = tableId;
  const table = state.tables.find(function (item) { return item.id === tableId; });
  if (!table) return;
  const result = await api('/api/orders?status=open&table=' + encodeURIComponent(table.name));
  const existing = (result.orders || []).find(function (order) {
    return order.type === 'dinein' && order.createdBy === state.me.id;
  });
  if (existing) {
    enterContinueOrder(existing);
    toast('已载入你的未结账订单，购物车已清空，可直接加菜');
  } else {
    resetAddingState();
  }
  const countInput = $('#customer-count');
  if (countInput) countInput.value = state.customerCount;
  renderCartBar();
}

function cartTotals() {
  const subtotal = state.cart.reduce(function (sum, item) { return sum + item.price * item.quantity; }, 0);
  const extra = (subtotal * ((Number(state.settings.serviceRate) || 0) + (Number(state.settings.taxRate) || 0))) / 100;
  return { subtotal: subtotal, total: subtotal + extra };
}

function renderCartBar() {
  const bar = $('#cart-bar');
  if (!bar) return;
  if (state.page !== 'order' || !state.cart.length) {
    bar.innerHTML = '';
    return;
  }
  const count = state.cart.reduce(function (sum, item) { return sum + item.quantity; }, 0);
  bar.innerHTML =
    '<div class="cart-bar">' +
      '<div><div class="cart-bar-left">本次新增 ' + count + ' 份' + (state.activeOrderId ? ' · 继续加菜' : '') + '</div>' +
      '<div class="cart-bar-total">' + money(cartTotals().total) + '</div></div>' +
      '<button class="cart-bar-btn" id="open-cart" type="button">查看购物车</button>' +
    '</div>';
  $('#open-cart').addEventListener('click', openCart);
}

function cartItemsHtml() {
  if (!state.cart.length) return '<div class="empty"><div class="empty-title">购物车为空</div></div>';
  return state.cart.map(function (item, index) {
    return '<div class="cart-item">' +
      '<div class="cart-item-top"><div class="cart-item-name">' + esc(item.name) + '</div>' +
      '<div class="cart-item-price">' + money(item.price * item.quantity) + '</div></div>' +
      '<div class="cart-controls">' +
        '<button class="qty-btn" data-delta="-1" data-index="' + index + '" type="button">−</button>' +
        '<span class="qty-value">' + esc(item.quantity) + '</span>' +
        '<button class="qty-btn" data-delta="1" data-index="' + index + '" type="button">+</button>' +
        '<button class="btn btn-ghost btn-sm" data-remove="' + index + '" type="button">删除</button>' +
      '</div>' +
      '<input class="input cart-note" data-note="' + index + '" value="' + esc(item.note) + '" placeholder="口味备注（可选）">' +
    '</div>';
  }).join('');
}

function openCart() {
  const modal = showModal({
    title: '购物车',
    content:
      orderedItemsHtml('已下单菜品（本次不会重复提交）') +
      '<div class="cart-new-title">本次新增菜品</div>' +
      '<div id="cart-modal-items">' + cartItemsHtml() + '</div>' +
      '<div class="form-group" style="margin-top:12px"><label class="form-label">订单备注</label>' +
      '<textarea class="textarea" id="customer-remark" placeholder="例如：少辣、不要香菜">' + esc(state.remark) + '</textarea></div>' +
      '<div class="summary-line"><span>菜品合计</span><span>' + money(cartTotals().subtotal) + '</span></div>' +
      '<div class="summary-line summary-total"><span>应付</span><span>' + money(cartTotals().total) + '</span></div>',
    confirmText: state.activeOrderId ? '提交加菜' : '提交订单',
    onConfirm: async function () {
      await submitOrder();
      return true;
    },
  });

  function refresh() {
    const body = modal.overlay.querySelector('#cart-modal-items');
    body.innerHTML = cartItemsHtml();
    $$('[data-delta]', body).forEach(function (button) {
      button.addEventListener('click', function () {
        const index = Number(button.dataset.index);
        state.cart[index].quantity += Number(button.dataset.delta);
        if (state.cart[index].quantity <= 0) state.cart.splice(index, 1);
        refresh();
        renderCartBar();
      });
    });
    $$('[data-remove]', body).forEach(function (button) {
      button.addEventListener('click', function () {
        state.cart.splice(Number(button.dataset.remove), 1);
        refresh();
        renderCartBar();
      });
    });
    $$('[data-note]', body).forEach(function (input) {
      input.addEventListener('input', function () {
        state.cart[Number(input.dataset.note)].note = input.value;
      });
    });
  }

  const remarkInput = modal.overlay.querySelector('#customer-remark');
  remarkInput.addEventListener('input', function () { state.remark = remarkInput.value; });
  refresh();
}

async function submitOrder() {
  if (!state.cart.length) throw new Error('请先选择本次要加的菜品');
  const items = state.cart.map(function (item) {
    return { dishId: item.dishId, quantity: item.quantity, note: item.note || '' };
  });
  const isAdding = !!state.activeOrderId;
  let result;
  if (isAdding) {
    result = await api('/api/orders/' + state.activeOrderId + '/items', {
      method: 'POST',
      body: { items: items },
    });
  } else {
    result = await api('/api/orders', {
      method: 'POST',
      body: {
        type: state.orderType,
        tableId: state.orderType === 'dinein' ? state.activeTableId : null,
        customerCount: state.customerCount,
        remark: state.remark,
        items: items,
      },
    });
  }
  const order = result.order;
  state.activeOrderId = order.id;
  state.orderedItems = orderItemsForDisplay(order);
  state.cart = [];
  state.remark = '';
  toast(isAdding ? '加菜成功' : '下单成功，单号 ' + order.code, 'success');
  renderCartBar();
  renderOrderedPanel();
  await loadOrders();
}

function statusBadge(status) {
  if (status === 'open') return '<span class="badge badge-orange">进行中</span>';
  if (status === 'paid') return '<span class="badge badge-green">已结账</span>';
  if (status === 'cancelled') return '<span class="badge badge-red">已取消</span>';
  return '<span class="badge">' + esc(status) + '</span>';
}

async function renderOrdersPage() {
  await loadOrders();
  let orders = state.orders;
  if (state.orderStatusFilter !== 'all') {
    orders = orders.filter(function (order) { return order.status === state.orderStatusFilter; });
  }
  const filters = [
    ['all', '全部'],
    ['open', '进行中'],
    ['paid', '已结账'],
    ['cancelled', '已取消'],
  ].map(function (item) {
    return '<button class="chip' + (state.orderStatusFilter === item[0] ? ' active' : '') + '" data-status="' + item[0] + '" type="button">' + item[1] + '</button>';
  }).join('');

  const list = orders.length ? orders.map(function (order) {
    return '<div class="order-card">' +
      '<div class="order-card-top"><span class="order-code">' + esc(order.code) + '</span><span class="order-total">' + money(order.totals.total) + '</span></div>' +
      '<div class="order-meta">' + esc(order.tableName) + ' · ' + esc(order.itemCount) + ' 份 · ' + esc(shortTime(order.createdAt)) + ' ' + statusBadge(order.status) + '</div>' +
      '<div class="row" style="margin-top:10px">' +
        '<button class="btn btn-ghost btn-sm" data-detail="' + order.id + '" type="button">查看详情</button>' +
        (order.status === 'open' ? '<button class="btn btn-primary btn-sm" data-continue="' + order.id + '" type="button">继续加菜</button>' : '') +
      '</div>' +
    '</div>';
  }).join('') : '<div class="empty"><div class="empty-title">暂无订单</div><div>去点菜页下一单吧</div></div>';

  $('#customer-page').innerHTML =
    '<div class="chip-row">' + filters + '</div>' + list;

  $$('[data-status]', $('#customer-page')).forEach(function (button) {
    button.addEventListener('click', function () {
      state.orderStatusFilter = button.dataset.status;
      renderOrdersPage();
    });
  });
  $$('[data-detail]', $('#customer-page')).forEach(function (button) {
    button.addEventListener('click', function () { showOrderDetail(button.dataset.detail); });
  });
  $$('[data-continue]', $('#customer-page')).forEach(function (button) {
    button.addEventListener('click', function () {
      const order = state.orders.find(function (item) { return item.id === button.dataset.continue; });
      if (!order) return;
      enterContinueOrder(order);
      state.page = 'order';
      renderApp();
    });
  });
}

function orderDetailHtml(order) {
  const items = (order.items || []).map(function (item) {
    return '<tr><td>' + esc(item.name) + (item.note ? '<div class="muted small">' + esc(item.note) + '</div>' : '') + '</td>' +
      '<td style="text-align:center">' + esc(item.quantity) + '</td>' +
      '<td style="text-align:right">' + money(item.price * item.quantity) + '</td></tr>';
  }).join('');
  const totals = order.totals || {};
  return '<table class="detail-table">' +
      '<tr><td>订单单号</td><td>' + esc(order.code) + '</td></tr>' +
      '<tr><td>桌台</td><td>' + esc(order.tableName) + '</td></tr>' +
      '<tr><td>人数</td><td>' + esc(order.customerCount) + '</td></tr>' +
      '<tr><td>下单时间</td><td>' + esc(fullTime(order.createdAt)) + '</td></tr>' +
      '<tr><td>状态</td><td>' + statusBadge(order.status) + '</td></tr>' +
      (order.remark ? '<tr><td>备注</td><td>' + esc(order.remark) + '</td></tr>' : '') +
    '</table>' +
    '<table class="detail-items"><thead><tr><th>菜品</th><th>数量</th><th style="text-align:right">金额</th></tr></thead><tbody>' + items + '</tbody></table>' +
    '<div style="margin-top:12px"><div class="summary-line"><span>小计</span><span>' + money(totals.subtotal || 0) + '</span></div>' +
    '<div class="summary-line"><span>优惠</span><span>-' + money(totals.discount || 0) + '</span></div>' +
    '<div class="summary-line summary-total"><span>合计</span><span>' + money(totals.total || 0) + '</span></div></div>';
}

async function showOrderDetail(id) {
  const result = await api('/api/orders/' + id);
  const order = result.order;
  const extra = order.status === 'open'
    ? '<div style="margin-top:14px;text-align:right"><button class="btn btn-primary btn-sm" data-continue-modal="' + order.id + '" type="button">继续加菜</button></div>'
    : '';
  const modal = showModal({
    title: '订单详情 · ' + order.code,
    content: orderDetailHtml(order) + extra,
    confirmText: '关闭',
    onConfirm: function () {},
  });
  const continueButton = modal.overlay.querySelector('[data-continue-modal]');
  if (continueButton) {
    continueButton.addEventListener('click', function () {
      enterContinueOrder(order);
      modal.close();
      state.page = 'order';
      renderApp();
    });
  }
}

document.addEventListener('DOMContentLoaded', init);
