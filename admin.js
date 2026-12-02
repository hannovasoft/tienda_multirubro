let adminSettings = {};
let adminProducts = [];
let adminOrders = [];
let adminSearchQuery = "";
let selectedWizardIndustry = INDUSTRY_PRESETS[0];
let productModalInstance = null;
let wizardModalInstance = null;
let adminProductFilter = "all";     // all | active | paused | out
let adminOrderFilter = "all";       // all o el nombre de un estado
let currentSettingsPane = "marca";
let settingsDirty = false;          // hay cambios sin guardar en "Mi tienda"

document.addEventListener("DOMContentLoaded", () => {
  productModalInstance = new bootstrap.Modal(document.getElementById("productModal"));
  wizardModalInstance = new bootstrap.Modal(document.getElementById("industryWizardModal"));

  document.getElementById("btnLogin").addEventListener("click", handleLogin);
  document.getElementById("btnGoogleLogin").addEventListener("click", startGoogleLogin);
  document.getElementById("btnLoginSignOut").addEventListener("click", signOutAdmin);
  document.getElementById("btnLogout").addEventListener("click", signOutAdmin);

  if (DEMO_MODE) {
    // Demostración: contraseña escrita en el código (solo oculta la pantalla, no protege los datos)
    if (sessionStorage.getItem("admin_logged_in") === "true") showDashboard();
  } else {
    // Tienda de un cliente: solo se entra con Google y con un email autorizado en la base de datos
    document.getElementById("loginHint").classList.add("d-none");
    document.getElementById("passwordLoginBlock").classList.add("d-none");
    document.getElementById("googleLoginBlock").classList.remove("d-none");
    initGoogleAuth();
  }

  // Buscador de inventario
  document.getElementById("adminSearchInput").addEventListener("input", (e) => {
    adminSearchQuery = e.target.value.toLowerCase();
    renderAdminProductsCards();
  });

  // Buscador en vivo dentro del Asistente de Rubros
  document.getElementById("wizardSearchInput").addEventListener("input", (e) => {
    renderWizardMacros(e.target.value.toLowerCase());
  });

  // Botones de Omitir o Aplicar Asistente de Rubros
  document.getElementById("btnSkipWizard").addEventListener("click", async () => {
    adminSettings.wizardCompleted = true;
    await DataService.saveSettings(adminSettings);
    wizardModalInstance.hide();
  });

  document.getElementById("btnApplyWizard").addEventListener("click", applyWizardSelection);
  document.getElementById("btnApplyBulkPrice").addEventListener("click", handleBulkPriceUpdate);
  document.getElementById("settingsForm").addEventListener("submit", handleSaveSettings);
  document.getElementById("productForm").addEventListener("submit", handleSaveProduct);

  // Editor de talles y colores del producto y vistas previas de estilo
  ["varPreset", "varColors", "varCustomSizes"].forEach(id => {
    document.getElementById(id).addEventListener("input", renderVariantGrid);
  });
  document.getElementById("confFontStyle").addEventListener("change", renderFontPreview);
  document.getElementById("confCartIcon").addEventListener("change", renderCartIconPreview);

  // La lista de fotos de categorías sigue a la lista de categorías de la sección 2
  document.getElementById("confCategories").addEventListener("change", () => {
    renderCategoryImageRows();
    renderOfferSlideRows();
  });
  document.getElementById("btnAddOfferSlide").addEventListener("click", () => {
    if (offerSlidesState.length >= MAX_OFFER_SLIDES) return;
    offerSlidesState.push(newOfferSlide());
    renderOfferSlideRows();
  });

  // Interfaz nueva del panel (menú de secciones, filtros y aviso de cambios sin guardar)
  try {
    initAdminUi();
  } catch (error) {
    console.error("No se pudo iniciar la interfaz del panel:", error);
  }
  document.getElementById("accCatImages").addEventListener("show.bs.collapse", renderCategoryImageRows);

  document.getElementById("prodImageFile").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = (ev) => {
        const preview = document.getElementById("imgPreview");
        preview.src = ev.target.result;
        preview.classList.remove("d-none");
      };
      reader.readAsDataURL(file);
    }
  });
});

/* ==========================================================================
   1. SISTEMA DE AYUDA INTERACTIVA (?) PARA EL USUARIO
   ========================================================================== */
function showHelp(title, text) {
  Swal.fire({
    icon: "question",
    title: title,
    text: text,
    confirmButtonText: "Entendido",
    confirmButtonColor: "#2563eb"
  });
}

/* ==========================================================================
   0.1 LOGIN CON GOOGLE (tiendas de clientes)
   Google solo confirma quién es la persona. Quién puede administrar lo decide la base de
   datos (tabla admins), y las políticas de Supabase rechazan todo lo demás aunque alguien
   intente saltearse esta pantalla.
   ========================================================================== */
let authClient = null;

function getAuthClient() {
  if (!authClient) {
    if (typeof supabase === "undefined" || !supabase.createClient) {
      throw new Error("No se pudo cargar la librería de login de Supabase");
    }
    authClient = supabase.createClient(API_CREDENTIALS.SUPABASE_URL, API_CREDENTIALS.SUPABASE_ANON_KEY, {
      auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
    });

    // Mantiene al día el token que usa el DataService (solo se guarda una variable)
    authClient.auth.onAuthStateChange((event, session) => {
      setAdminAccessToken(session ? session.access_token : null);
    });
  }
  return authClient;
}

function showLoginMessage(text, offerSwitchAccount = false) {
  const box = document.getElementById("loginMessage");
  box.innerText = text;
  box.classList.toggle("d-none", text === "");
  document.getElementById("btnLoginSignOut").classList.toggle("d-none", !offerSwitchAccount);
}

// Si Google o Supabase devolvieron un error en la dirección, se lo mostramos a la persona
function readAuthErrorFromUrl() {
  const search = String(window.location.search || "").replace(/^\?/, "");
  const hash = String(window.location.hash || "").replace(/^#/, "");
  return new URLSearchParams(`${search}&${hash}`).get("error_description") || "";
}

async function startGoogleLogin() {
  try {
    const { error } = await getAuthClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}${window.location.pathname}` }
    });
    if (error) throw error;
  } catch (error) {
    console.error("Error al iniciar sesión con Google:", error);
    showLoginMessage("No se pudo iniciar el login con Google. Revisá que el proveedor esté activado en Supabase.");
  }
}

// Le pregunta a la base de datos si el email de la sesión es administrador (función is_admin del SQL)
async function checkIsAdmin(accessToken) {
  try {
    const res = await fetch(`${API_CREDENTIALS.SUPABASE_URL}/rest/v1/rpc/is_admin`, {
      method: "POST",
      headers: {
        "apikey": API_CREDENTIALS.SUPABASE_ANON_KEY,
        "Authorization": `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    return res.ok && (await res.json()) === true;
  } catch (error) {
    console.error("No se pudo verificar el permiso de administrador:", error);
    return false;
  }
}

async function initGoogleAuth() {
  try {
    const authError = readAuthErrorFromUrl();
    const { data } = await getAuthClient().auth.getSession();
    const session = data && data.session;

    if (!session) {
      showLoginMessage(authError ? `No se pudo iniciar sesión con Google: ${authError}` : "");
      return;
    }

    setAdminAccessToken(session.access_token);

    if (await checkIsAdmin(session.access_token)) {
      showLoginMessage("");
      showDashboard();
      return;
    }

    setAdminAccessToken(null);
    showLoginMessage(`La cuenta ${session.user.email} no tiene permiso para administrar esta tienda.`, true);
  } catch (error) {
    console.error("Error al iniciar el login:", error);
    showLoginMessage("No se pudo cargar el sistema de login. Revisá tu conexión y recargá la página.");
  }
}

async function signOutAdmin() {
  if (DEMO_MODE) {
    sessionStorage.removeItem("admin_logged_in");
  } else {
    try {
      await getAuthClient().auth.signOut();
    } catch (error) {
      console.error("Error al cerrar sesión:", error);
    }
    setAdminAccessToken(null);
  }
  location.reload();
}

function handleLogin() {
  const pass = document.getElementById("adminPasswordInput").value;
  if (pass === "admin123") {
    sessionStorage.setItem("admin_logged_in", "true");
    showDashboard();
  } else {
    Swal.fire("Error", DEMO_MODE ? "Contraseña incorrecta. Probá con: admin123" : "Contraseña incorrecta.", "error");
  }
}

async function showDashboard() {
  document.getElementById("loginScreen").classList.add("d-none");
  document.getElementById("adminDashboard").classList.remove("d-none");

  adminSettings = (await DataService.getSettings()) || {};
  adminProducts = (await DataService.getProducts()) || [];
  adminOrders = (await DataService.getOrders()) || [];

  fillSettingsForm();
  renderAdminProductsCards();
  renderAdminOrders();
  updateDashboardMetrics();
  showAdminView("tabHome");

  // Si es la primera vez que entra, le abrimos automáticamente el Asistente de Rubros
  if (!adminSettings.wizardCompleted) {
    openIndustryWizard();
  }
}

/* ==========================================================================
   2. ASISTENTE DE 14 MACRO-RUBROS CON BUSCADOR Y SUB-OPCIONES TILDABLES
   ========================================================================== */
function openIndustryWizard() {
  document.getElementById("wizardSearchInput").value = "";
  const currentPreset = INDUSTRY_PRESETS.find(p => p.id === adminSettings.selectedIndustryId) || INDUSTRY_PRESETS[0];
  selectedWizardIndustry = currentPreset;
  renderWizardMacros("");
  renderWizardSubcategories(selectedWizardIndustry);
  wizardModalInstance.show();
}

function renderWizardMacros(filterText = "") {
  const grid = document.getElementById("wizardMacrosGrid");
  grid.innerHTML = "";

  const filtered = INDUSTRY_PRESETS.filter(preset => {
    const inName = preset.name.toLowerCase().includes(filterText);
    const inSubs = preset.subcategories.some(s =>
      s.name.toLowerCase().includes(filterText) ||
      s.cats.some(c => c.toLowerCase().includes(filterText))
    );
    return inName || inSubs;
  });

  filtered.forEach(preset => {
    const isSelected = preset.id === selectedWizardIndustry.id;
    const col = document.createElement("div");
    col.className = "col";
    col.innerHTML = `
      <div class="preset-macro-card ${isSelected ? 'selected' : ''}" onclick="selectWizardMacro('${preset.id}')">
        <div class="fs-4 mb-1">${preset.icon}</div>
        <div class="fw-bold small">${preset.name}</div>
      </div>
    `;
    grid.appendChild(col);
  });
}

function selectWizardMacro(presetId) {
  const found = INDUSTRY_PRESETS.find(p => p.id === presetId);
  if (!found) return;
  selectedWizardIndustry = found;
  renderWizardMacros(document.getElementById("wizardSearchInput").value.toLowerCase());
  renderWizardSubcategories(found);
}

function renderWizardSubcategories(preset) {
  const container = document.getElementById("wizardSubcatsCheckboxes");
  container.innerHTML = "";
  document.getElementById("wizardColorPicker").value = preset.color;

  preset.subcategories.forEach((sub, idx) => {
    const col = document.createElement("div");
    col.className = "col-12 col-md-6";
    col.innerHTML = `
      <div class="form-check bg-white p-2 ps-4 rounded-3 border">
        <input class="form-check-input wizard-sub-check" type="checkbox" id="subCheck_${idx}" value="${idx}" checked onchange="recalculateWizardCategories()">
        <label class="form-check-label small fw-semibold d-block" for="subCheck_${idx}">
          ${sub.name}
          <span class="d-block text-muted fw-normal" style="font-size:0.7rem;">${sub.cats.join(", ")}</span>
        </label>
      </div>
    `;
    container.appendChild(col);
  });

  recalculateWizardCategories();
}

function recalculateWizardCategories() {
  const checkedIndexes = Array.from(document.querySelectorAll(".wizard-sub-check:checked")).map(cb => Number(cb.value));
  let combined = ["Todos"];

  checkedIndexes.forEach(idx => {
    const sub = selectedWizardIndustry.subcategories[idx];
    if (sub) {
      sub.cats.forEach(c => {
        if (!combined.includes(c)) combined.push(c);
      });
    }
  });

  document.getElementById("wizardCustomCategories").value = combined.join(", ");
}

async function applyWizardSelection() {
  const rawCats = document.getElementById("wizardCustomCategories").value;
  const categoriesArray = rawCats.split(",").map(c => c.trim()).filter(c => c !== "");
  if (!categoriesArray.includes("Todos")) categoriesArray.unshift("Todos");

  adminSettings = {
    ...adminSettings,
    wizardCompleted: true,
    selectedIndustryId: selectedWizardIndustry.id,
    variantPlaceholder: selectedWizardIndustry.variantHint,
    slogan: selectedWizardIndustry.slogan,
    primaryColor: document.getElementById("wizardColorPicker").value,
    bannerUrl: selectedWizardIndustry.banner,
    categories: categoriesArray
  };

  await DataService.saveSettings(adminSettings);
  fillSettingsForm();
  updateDashboardMetrics();
  wizardModalInstance.hide();

  Swal.fire({
    icon: "success",
    title: `¡Rubro ${selectedWizardIndustry.name} aplicado!`,
    text: "Se configuraron las categorías, colores, portada y sugerencias de variantes. Podés modificar lo que quieras cuando gustes.",
    confirmButtonColor: "#2563eb"
  });
}

/* ==========================================================================
   3. NAVEGACIÓN, INVENTARIO Y PEDIDOS
   ========================================================================== */
/* ==========================================================================
   NAVEGACIÓN DEL PANEL
   ========================================================================== */
const ADMIN_VIEWS = {
  tabHome: "Resumen",
  tabProducts: "Productos",
  tabOrders: "Pedidos",
  tabSettings: "Mi tienda"
};

function showAdminView(viewId) {
  if (!ADMIN_VIEWS[viewId]) return;

  Object.keys(ADMIN_VIEWS).forEach(id => {
    document.getElementById(id).classList.toggle("d-none", id !== viewId);
  });
  document.querySelectorAll("[data-view]").forEach(button => {
    button.classList.toggle("active", button.dataset.view === viewId);
  });
  document.getElementById("adminPageTitle").textContent = ADMIN_VIEWS[viewId];

  if (viewId === "tabHome") renderHome();
  if (viewId === "tabSettings") showSettingsPane(currentSettingsPane);
  if (typeof window.scrollTo === "function") window.scrollTo({ top: 0, behavior: "smooth" });
}

// Se mantiene por compatibilidad con versiones anteriores del panel
function switchAdminTab(tabId) {
  showAdminView(tabId);
}

function goToOrders(filter) {
  adminOrderFilter = filter || "all";
  renderAdminOrders();
  showAdminView("tabOrders");
}

function goToProducts(filter) {
  adminProductFilter = filter || "all";
  renderAdminProductsCards();
  showAdminView("tabProducts");
}

function openSettingsPane(pane) {
  currentSettingsPane = pane;
  showAdminView("tabSettings");
}

/* ==========================================================================
   MI TIENDA: SECCIONES Y AVISO DE CAMBIOS SIN GUARDAR
   ========================================================================== */
function showSettingsPane(pane) {
  currentSettingsPane = pane;
  document.querySelectorAll("#settingsForm .ad-pane").forEach(el => el.classList.toggle("active", el.dataset.pane === pane));
  document.querySelectorAll("#settingsNav [data-pane]").forEach(btn => btn.classList.toggle("active", btn.dataset.pane === pane));

  if (pane === "categorias") renderCategoryImageRows();
  if (pane === "ofertas") renderOfferSlideRows();
}

function updateSaveBar() {
  document.getElementById("settingsSaveBar").classList.toggle("is-dirty", settingsDirty);
  document.getElementById("settingsDirtyText").textContent = settingsDirty ? "Tenés cambios sin guardar" : "Todo guardado";
}

function markSettingsDirty() {
  settingsDirty = true;
  updateSaveBar();
}

function markSettingsClean() {
  settingsDirty = false;
  updateSaveBar();
}

/* ==========================================================================
   RESUMEN (pantalla de inicio)
   ========================================================================== */
function homeItem({ tone, icon, title, text, actionLabel, onclick, done }) {
  return `
    <div class="ad-item ${done ? "is-done" : ""}">
      <div class="ad-item-icon tone-${tone}"><i class="bi ${icon}"></i></div>
      <div class="ad-item-main">
        <div class="ad-item-title">${title}</div>
        <div class="ad-item-text">${text}</div>
      </div>
      ${actionLabel ? `<button type="button" class="ad-btn ad-btn-soft ad-btn-sm" onclick="${onclick}">${actionLabel}</button>` : ""}
    </div>`;
}

function renderHomeAttention() {
  const pending = adminOrders.filter(o => o.status === "Pendiente").length;
  const preparing = adminOrders.filter(o => o.status === "En preparación").length;
  const toDeliver = adminOrders.filter(o => o.status === "Despachado").length;
  const outOfStock = adminProducts.filter(p => p.active !== false && getTotalStock(p) <= 0).length;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const items = [];

  if (pending > 0) items.push(homeItem({ tone: "warning", icon: "bi-hourglass-split", title: plural(pending, "pedido pendiente", "pedidos pendientes"),
    text: "Confirmalos con el cliente por WhatsApp antes de prepararlos.", actionLabel: "Ver", onclick: "goToOrders('Pendiente')" }));
  if (preparing > 0) items.push(homeItem({ tone: "info", icon: "bi-box-seam", title: plural(preparing, "pedido en preparación", "pedidos en preparación"),
    text: "Cuando salgan o estén listos, pasalos al siguiente estado.", actionLabel: "Ver", onclick: "goToOrders('En preparación')" }));
  if (toDeliver > 0) items.push(homeItem({ tone: "primary", icon: "bi-truck", title: plural(toDeliver, "pedido por entregar", "pedidos por entregar"),
    text: "Marcalos como entregados cuando el cliente los reciba.", actionLabel: "Ver", onclick: "goToOrders('Despachado')" }));
  if (outOfStock > 0) items.push(homeItem({ tone: "danger", icon: "bi-exclamation-triangle", title: plural(outOfStock, "producto sin stock", "productos sin stock"),
    text: "No se pueden comprar hasta que cargues stock.", actionLabel: "Ver", onclick: "goToProducts('out')" }));
  if (adminProducts.length === 0) items.push(homeItem({ tone: "primary", icon: "bi-plus-circle", title: "Todavía no cargaste productos",
    text: "Sumá el primero con su foto, precio y stock.", actionLabel: "Cargar", onclick: "openProductModal()" }));

  if (items.length === 0) {
    items.push(homeItem({ tone: "success", icon: "bi-check2-circle", title: "Todo en orden",
      text: "No hay pedidos ni productos que necesiten tu atención." }));
  }
  document.getElementById("homeAttention").innerHTML = items.join("");
}

function renderHomeSetup() {
  const has = key => String(adminSettings[key] || "").trim() !== "";
  const steps = [
    { done: has("whatsapp"), title: "Cargá tu WhatsApp", text: "Es donde te llegan los pedidos.", onclick: "openSettingsPane('marca')" },
    { done: has("logoUrl"), title: "Subí tu logo", text: "Se ve en el encabezado de la tienda.", onclick: "openSettingsPane('marca')" },
    { done: adminProducts.length > 0, title: "Cargá tu primer producto", text: "Con foto, precio y stock.", onclick: "openProductModal()" },
    { done: Object.keys(adminSettings.categoryImages || {}).length > 0, title: "Poné fotos a tus categorías", text: "Aparecen como cuadros en la portada.", onclick: "openSettingsPane('categorias')" },
    { done: has("sellerLegalName") && has("sellerTaxId"), title: "Completá tus datos de vendedor", text: "Nombre o razón social y CUIT.", onclick: "openSettingsPane('legales')" }
  ];

  const doneCount = steps.filter(s => s.done).length;
  const percent = Math.round((doneCount / steps.length) * 100);
  document.getElementById("homeSetupPercent").textContent = `${percent}%`;
  document.getElementById("homeSetupBar").style.width = `${percent}%`;

  document.getElementById("homeSetup").innerHTML = steps.map(step => `
    <div class="ad-item ${step.done ? "is-done" : ""}">
      <div class="ad-check ${step.done ? "done" : ""}"><i class="bi bi-check-lg"></i></div>
      <div class="ad-item-main">
        <div class="ad-item-title">${step.title}</div>
        <div class="ad-item-text">${step.text}</div>
      </div>
      ${step.done ? "" : `<button type="button" class="ad-btn ad-btn-ghost ad-btn-sm" onclick="${step.onclick}">Hacer</button>`}
    </div>`).join("");
}

function renderHomeRecentOrders() {
  const box = document.getElementById("homeRecentOrders");
  const recent = adminOrders.slice(0, 5);

  if (recent.length === 0) {
    box.innerHTML = `<div class="ad-item-text">Cuando llegue el primer pedido, lo vas a ver acá.</div>`;
    return;
  }

  const currency = escapeHtml(adminSettings.currency || "$");
  box.innerHTML = recent.map(order => `
    <div class="ad-item">
      <div class="ad-item-icon tone-info"><i class="bi bi-bag"></i></div>
      <div class="ad-item-main">
        <div class="ad-item-title">#${String(order.id).slice(-4)} - ${escapeHtml(order.customer)}</div>
        <div class="ad-item-text">${escapeHtml(order.date)}</div>
      </div>
      <div class="text-end">
        <div class="fw-bold">${currency}${Number(order.total || 0).toLocaleString("es-AR")}</div>
        <span class="ad-badge ${ORDER_STATUS_TONES[order.status] || "tone-muted"}">${escapeHtml(getOrderStatusLabel(order))}</span>
      </div>
    </div>`).join("");
}

function renderHome() {
  const month = new Date().toLocaleDateString("es-AR", { month: "long", year: "numeric" });
  document.getElementById("homeSubtitle").textContent = `Así va tu tienda en ${month}.`;
  renderHomeAttention();
  renderHomeSetup();
  renderHomeRecentOrders();
}

// Cantidad de pedidos pendientes en el menú
function updateNavBadges() {
  const pending = adminOrders.filter(o => o.status === "Pendiente").length;
  ["navBadgeOrders", "navBadgeOrdersMobile"].forEach(id => {
    const badge = document.getElementById(id);
    badge.textContent = pending;
    badge.classList.toggle("d-none", pending === 0);
  });
}

// Nombre y logo de la tienda en el menú lateral y la barra superior
function updateAdminBrand() {
  const name = adminSettings.storeName || "Mi tienda";
  document.getElementById("adminBrandName").textContent = name;
  document.getElementById("adminTopStore").textContent = name;

  const logoBox = document.getElementById("adminBrandLogo");
  const logoUrl = String(adminSettings.logoUrl || "").trim();
  logoBox.innerHTML = "";

  if (logoUrl) {
    const img = document.createElement("img");
    img.src = optimizeImageUrl(logoUrl, 120);
    img.alt = name;
    logoBox.appendChild(img);
  } else {
    const icon = document.createElement("i");
    icon.className = "bi bi-shop";
    logoBox.appendChild(icon);
  }
}

// Eventos de la interfaz nueva (menú de secciones, filtros y aviso de cambios sin guardar)
function initAdminUi() {
  document.getElementById("settingsNav").addEventListener("click", event => {
    const button = event.target.closest("[data-pane]");
    if (button) showSettingsPane(button.dataset.pane);
  });

  const form = document.getElementById("settingsForm");
  form.addEventListener("input", markSettingsDirty);
  form.addEventListener("change", markSettingsDirty);

  // Si un campo obligatorio está vacío en otra sección, se abre esa sección para que se vea
  form.addEventListener("invalid", event => {
    const pane = event.target.closest("[data-pane]");
    if (pane) showSettingsPane(pane.dataset.pane);
  }, true);

  // Avisa antes de cerrar la página si quedaron cambios sin guardar
  window.addEventListener("beforeunload", event => {
    if (settingsDirty) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  document.getElementById("productFilters").addEventListener("click", event => {
    const button = event.target.closest("[data-filter]");
    if (button) setProductFilter(button.dataset.filter);
  });
  document.getElementById("orderFilters").addEventListener("click", event => {
    const button = event.target.closest("[data-filter]");
    if (button) setOrderFilter(button.dataset.filter);
  });
}

function updateDashboardMetrics() {
  document.getElementById("statTotalProducts").innerText = adminProducts.length;
  document.getElementById("statOutStock").innerText = adminProducts.filter(p => getTotalStock(p) <= 0).length;
  document.getElementById("statPendingOrders").innerText = adminOrders.filter(o => o.status === "Pendiente").length;

  const bulkSelect = document.getElementById("bulkCategorySelect");
  bulkSelect.innerHTML = "";
  
  (adminSettings.categories || []).forEach(cat => {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.innerText = cat === "Todos" ? "Todas las categorías" : cat;
    bulkSelect.appendChild(opt);
  });

  renderMonthlyStats();
  updateNavBadges();
  updateAdminBrand();
  renderHome();
}

const PRODUCT_FILTERS = [["all", "Todos"], ["active", "Activos"], ["paused", "Pausados"], ["out", "Sin stock"]];

function productMatchesFilter(product, filter) {
  if (filter === "active") return product.active !== false;
  if (filter === "paused") return product.active === false;
  if (filter === "out") return getTotalStock(product) <= 0;
  return true;
}

function setProductFilter(filter) {
  adminProductFilter = filter;
  renderAdminProductsCards();
}

function clearProductFilters() {
  adminProductFilter = "all";
  adminSearchQuery = "";
  document.getElementById("adminSearchInput").value = "";
  renderAdminProductsCards();
}

function renderProductFilters() {
  document.getElementById("productFilters").innerHTML = PRODUCT_FILTERS.map(([key, label]) => {
    const count = adminProducts.filter(p => productMatchesFilter(p, key)).length;
    return `<button type="button" class="ad-chip-btn ${key === adminProductFilter ? "active" : ""}" data-filter="${key}">${label} <span class="ad-count">${count}</span></button>`;
  }).join("");
}

function renderAdminProductsCards() {
  renderProductFilters();

  const container = document.getElementById("adminProductsList");
  container.innerHTML = "";

  if (adminProducts.length === 0) {
    container.innerHTML = `
      <div class="ad-empty" style="grid-column: 1 / -1;">
        <div class="ad-empty-icon"><i class="bi bi-box-seam"></i></div>
        <h3>Todavía no cargaste productos</h3>
        <p>Sumá el primero con su foto, precio y stock.</p>
        <button type="button" class="ad-btn ad-btn-primary" onclick="openProductModal()"><i class="bi bi-plus-lg"></i> Cargar mi primer producto</button>
      </div>`;
    return;
  }

  const filtered = adminProducts.filter(p =>
    productMatchesFilter(p, adminProductFilter) && (
      (p.title && p.title.toLowerCase().includes(adminSearchQuery)) ||
      (p.category && p.category.toLowerCase().includes(adminSearchQuery))
    )
  );

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="ad-empty" style="grid-column: 1 / -1;">
        <div class="ad-empty-icon"><i class="bi bi-search"></i></div>
        <h3>No encontramos productos</h3>
        <p>Probá con otra búsqueda o con otro filtro.</p>
        <button type="button" class="ad-btn ad-btn-soft" onclick="clearProductFilters()">Ver todos los productos</button>
      </div>`;
    return;
  }

  filtered.forEach(p => {
    const isActive = p.active !== false;
    const variantsCount = Array.isArray(p.variants) ? p.variants.length : 0;
    const hasVariantStock = getVariantStockList(p).length > 0;
    const totalStock = getTotalStock(p);

    const card = document.createElement("article");
    card.className = `ad-product ${!isActive ? "is-paused" : ""}`;
    card.innerHTML = `
      <img class="ad-product-img" src="${escapeHtml(optimizeImageUrl(p.image, 200))}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async">
      <div class="ad-product-main">
        <div class="ad-product-tags">
          <span class="ad-tag">${escapeHtml(p.category) || "Sin categoría"}</span>
          ${variantsCount > 0 ? `<span class="ad-badge tone-primary">${variantsCount} opciones</span>` : ""}
          ${totalStock <= 0 ? `<span class="ad-badge tone-danger">Sin stock</span>` : ""}
          ${!isActive ? `<span class="ad-badge tone-warning">Pausado</span>` : ""}
        </div>
        <h3 class="ad-product-title">${escapeHtml(p.title) || "Sin título"}</h3>
        <div class="ad-product-fields">
          <div class="ad-field">
            <label>Precio</label>
            <input type="number" value="${escapeHtml(p.price || 0)}" onchange="quickUpdate(${p.id}, 'price', this.value)">
          </div>
          <div class="ad-field">
            <label>Stock</label>
            <input type="number" class="${totalStock <= 0 ? "is-out" : ""}" value="${totalStock}" ${hasVariantStock ? 'readonly title="Se edita con el lápiz: stock por talle y color"' : `onchange="quickUpdate(${p.id}, 'stock', this.value)"`}>
          </div>
        </div>
      </div>
      <div class="ad-product-actions">
        <div class="form-check form-switch m-0" title="Visible en la tienda">
          <input class="form-check-input" type="checkbox" role="switch" ${isActive ? "checked" : ""} onchange="toggleProductActive(${p.id}, this.checked)">
        </div>
        <button type="button" class="ad-icon-btn" onclick="openProductModal(${p.id})" title="Editar" aria-label="Editar producto"><i class="bi bi-pencil"></i></button>
        <button type="button" class="ad-icon-btn ad-danger" onclick="removeProduct(${p.id})" title="Eliminar" aria-label="Eliminar producto"><i class="bi bi-trash"></i></button>
      </div>
    `;
    container.appendChild(card);
  });
}

async function quickUpdate(productId, field, newValue) {
  const prod = adminProducts.find(p => p.id === productId);
  if (!prod) return;
  prod[field] = Number(newValue);
  await DataService.saveProduct(prod);
  renderAdminProductsCards();
  updateDashboardMetrics();

  Swal.fire({
    toast: true,
    position: "bottom-end",
    icon: "success",
    title: "Guardado",
    showConfirmButton: false,
    timer: 900
  });
}

async function toggleProductActive(productId, isChecked) {
  const prod = adminProducts.find(p => p.id === productId);
  if (!prod) return;
  prod.active = isChecked;
  await DataService.saveProduct(prod);
  renderAdminProductsCards();
}

async function handleBulkPriceUpdate() {
  const category = document.getElementById("bulkCategorySelect").value;
  const percent = Number(document.getElementById("bulkPercentInput").value);

  if (!percent || percent === 0) {
    Swal.fire("Atención", "Ingresá un porcentaje válido.", "warning");
    return;
  }

  const multiplier = 1 + (percent / 100);
  adminProducts.forEach(p => {
    if (category === "Todos" || p.category === category) {
      p.price = Math.round(Number(p.price) * multiplier);
      if (p.comparePrice > 0) {
        p.comparePrice = Math.round(Number(p.comparePrice) * multiplier);
      }
    }
  });

  await DataService.saveAllProducts(adminProducts);
  renderAdminProductsCards();
  document.getElementById("bulkPercentInput").value = "";
  Swal.fire("Precios actualizados", `Se aplicó un ${percent}% a ${category}.`, "success");
}

/* Estados de los pedidos: Pendiente -> En preparación -> Despachado -> Entregado (o Cancelado) */
const ORDER_STATUS_BADGES = {
  "Pendiente": "bg-warning text-dark",
  "En preparación": "bg-info text-dark",
  "Despachado": "bg-primary",
  "Entregado": "bg-success",
  "Cancelado": "bg-secondary"
};

const ORDER_NEXT_STATUS = {
  "Pendiente": "En preparación",
  "En preparación": "Despachado",
  "Despachado": "Entregado"
};

// Los pedidos con retiro en el local no se "despachan": quedan "listos para retirar"
function isPickupOrder(order) {
  return !String(order.delivery || "").startsWith("Envío");
}

function getOrderStatusLabel(order) {
  return (order.status === "Despachado" && isPickupOrder(order)) ? "Listo para retirar" : order.status;
}

function getNextActionLabel(order) {
  const next = ORDER_NEXT_STATUS[order.status];
  if (next === "En preparación") return "Pasar a En preparación";
  if (next === "Despachado") return isPickupOrder(order) ? "Listo para retirar" : "Marcar Despachado";
  if (next === "Entregado") return "Marcar Entregado";
  return "";
}

// Mensaje que se abre en WhatsApp para avisarle al cliente, según el estado de su pedido
function buildOrderWhatsappMessage(order) {
  const store = adminSettings.storeName || "la tienda";
  const code = String(order.id).slice(-4);
  const byStatus = {
    "Pendiente": "Recibimos tu pedido y lo estamos revisando para coordinar los detalles.",
    "En preparación": "Tu pedido ya está en preparación.",
    "Despachado": isPickupOrder(order) ? "Tu pedido ya está listo para retirar." : "Tu pedido ya fue despachado.",
    "Entregado": "¡Gracias por tu compra! Cualquier consulta, escribinos.",
    "Cancelado": "Tu pedido fue cancelado. Si querés, escribinos y lo coordinamos de nuevo."
  };
  return `Hola ${order.customer}! Te escribimos de ${store} por tu pedido #${code}. ${byStatus[order.status] || ""}`.trim();
}

const ORDER_STATUS_TONES = {
  "Pendiente": "tone-warning",
  "En preparación": "tone-info",
  "Despachado": "tone-primary",
  "Entregado": "tone-success",
  "Cancelado": "tone-muted"
};

const ORDER_FILTERS = [
  ["all", "Todos"], ["Pendiente", "Pendientes"], ["En preparación", "En preparación"],
  ["Despachado", "Despachados"], ["Entregado", "Entregados"], ["Cancelado", "Cancelados"]
];

function orderMatchesFilter(order, filter) {
  return filter === "all" || order.status === filter;
}

function setOrderFilter(filter) {
  adminOrderFilter = filter;
  renderAdminOrders();
}

function renderOrderFilters() {
  document.getElementById("orderFilters").innerHTML = ORDER_FILTERS.map(([key, label]) => {
    const count = adminOrders.filter(o => orderMatchesFilter(o, key)).length;
    return `<button type="button" class="ad-chip-btn ${key === adminOrderFilter ? "active" : ""}" data-filter="${key}">${label} <span class="ad-count">${count}</span></button>`;
  }).join("");
}

// Línea de avance del pedido: Pendiente, Preparando, Despachado (o Para retirar) y Entregado
function buildOrderStepper(order) {
  if (order.status === "Cancelado") return "";

  const steps = [
    ["Pendiente", "Pendiente"],
    ["En preparación", "Preparando"],
    ["Despachado", isPickupOrder(order) ? "Para retirar" : "Despachado"],
    ["Entregado", "Entregado"]
  ];
  const current = steps.findIndex(([status]) => status === order.status);
  const delivered = order.status === "Entregado";

  return `<div class="ad-stepper" aria-label="Avance del pedido">` + steps.map(([status, label], index) => {
    const done = index < current || delivered;
    const isCurrent = index === current && !delivered;
    return `
      <div class="ad-step ${done ? "done" : ""} ${isCurrent ? "current" : ""}">
        <div class="ad-step-dot">${done ? `<i class="bi bi-check-lg"></i>` : ""}</div>
        <div class="ad-step-label">${label}</div>
      </div>
      ${index < steps.length - 1 ? `<div class="ad-step-line ${index < current || delivered ? "done" : ""}"></div>` : ""}`;
  }).join("") + `</div>`;
}

function renderAdminOrders() {
  renderOrderFilters();

  const container = document.getElementById("adminOrdersList");
  container.innerHTML = "";

  if (adminOrders.length === 0) {
    container.innerHTML = `
      <div class="ad-empty" style="grid-column: 1 / -1;">
        <div class="ad-empty-icon"><i class="bi bi-bag"></i></div>
        <h3>Todavía no hay pedidos</h3>
        <p>Cuando un cliente te mande uno, aparece acá con todo el detalle.</p>
      </div>`;
    return;
  }

  const visible = adminOrders.filter(order => orderMatchesFilter(order, adminOrderFilter));
  if (visible.length === 0) {
    container.innerHTML = `
      <div class="ad-empty" style="grid-column: 1 / -1;">
        <div class="ad-empty-icon"><i class="bi bi-funnel"></i></div>
        <h3>No hay pedidos en este estado</h3>
        <p>Probá con otro filtro.</p>
        <button type="button" class="ad-btn ad-btn-soft" onclick="setOrderFilter('all')">Ver todos los pedidos</button>
      </div>`;
    return;
  }

  const currency = escapeHtml(adminSettings.currency || "$");

  visible.forEach(order => {
    const nextLabel = getNextActionLabel(order);
    const canCancel = ["Pendiente", "En preparación", "Despachado"].includes(order.status);
    const phone = String(order.phone || "").replace(/\D/g, "");
    const whatsappUrl = phone
      ? `https://wa.me/${phone}?text=${encodeURIComponent(buildOrderWhatsappMessage(order))}`
      : "";

    const itemsHtml = (order.items || []).map(i =>
      `<div>• ${i.quantity}x <strong>${escapeHtml(i.title)}</strong> ${i.variant ? `(${escapeHtml(i.variant)})` : ""}</div>`
    ).join("");

    const card = document.createElement("article");
    card.className = "ad-order";
    card.innerHTML = `
      <div class="ad-order-head">
        <div>
          <div class="ad-order-name">#${String(order.id).slice(-4)} - ${escapeHtml(order.customer)}</div>
          <div class="ad-order-date">${escapeHtml(order.date)}</div>
        </div>
        <span class="ad-badge ${ORDER_STATUS_TONES[order.status] || "tone-muted"}">${escapeHtml(getOrderStatusLabel(order))}</span>
      </div>
      ${buildOrderStepper(order)}
      <div class="ad-order-items">${itemsHtml}</div>
      <div class="ad-order-meta">
        <span><i class="bi bi-truck"></i>${escapeHtml(order.delivery)}</span>
        <span><i class="bi bi-wallet2"></i>${escapeHtml(order.payment)}</span>
        ${phone ? `<span><i class="bi bi-telephone"></i>+${escapeHtml(phone)}</span>` : ""}
      </div>
      <div class="ad-order-foot">
        <span class="ad-order-total">${currency}${Number(order.total || 0).toLocaleString("es-AR")}</span>
        <div class="ad-order-actions">
          ${whatsappUrl
            ? `<a class="ad-btn ad-btn-soft ad-btn-sm" href="${escapeHtml(whatsappUrl)}" target="_blank" rel="noopener"><i class="bi bi-whatsapp"></i> WhatsApp</a>`
            : `<span class="ad-tag align-self-center">Sin teléfono</span>`}
          ${nextLabel ? `<button type="button" class="ad-btn ad-btn-primary ad-btn-sm" onclick="advanceOrder(${order.id})"><i class="bi bi-arrow-right-circle"></i> ${nextLabel}</button>` : ""}
          ${canCancel ? `<button type="button" class="ad-btn ad-btn-ghost ad-btn-sm" onclick="cancelOrder(${order.id})">Cancelar</button>` : ""}
          <button type="button" class="ad-icon-btn ad-danger" onclick="deleteOrderItem(${order.id})" title="Borrar pedido" aria-label="Borrar pedido"><i class="bi bi-trash"></i></button>
        </div>
      </div>
    `;
    container.appendChild(card);
  });
}

// Cambia el estado y refresca todo. El stock se mueve solo (se descuenta al pasar a "En preparación")
async function changeOrderStatus(orderId, newStatus) {
  const before = adminOrders.find(o => o.id === orderId);
  const result = await DataService.updateOrderStatus(orderId, newStatus);

  if (result === false) {
    Swal.fire("No se pudo actualizar", "No se pudo cambiar el estado del pedido. Abrí la consola del navegador (F12) para ver el detalle.", "error");
    return;
  }

  adminOrders = await DataService.getOrders();
  adminProducts = await DataService.getProducts();
  renderAdminOrders();
  renderAdminProductsCards();
  updateDashboardMetrics();

  let message = `Pedido: ${getOrderStatusLabel(result)}`;
  if (before && before.stockDiscounted !== result.stockDiscounted) {
    message += result.stockDiscounted ? ". Stock descontado." : ". Stock devuelto.";
  }

  Swal.fire({ toast: true, position: "bottom-end", icon: "success", title: message, showConfirmButton: false, timer: 1800 });
}

async function advanceOrder(orderId) {
  const order = adminOrders.find(o => o.id === orderId);
  const next = order ? ORDER_NEXT_STATUS[order.status] : null;
  if (next) await changeOrderStatus(orderId, next);
}

async function cancelOrder(orderId) {
  const res = await Swal.fire({
    title: "¿Cancelar el pedido?",
    text: "Si ya tenía el stock descontado, se devuelve automáticamente.",
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "Sí, cancelar",
    cancelButtonText: "Volver"
  });

  if (res.isConfirmed) await changeOrderStatus(orderId, "Cancelado");
}

// Se mantiene por compatibilidad con versiones anteriores del panel
async function markOrderDelivered(orderId) {
  await changeOrderStatus(orderId, "Entregado");
}

async function deleteOrderItem(orderId) {
  const confirmation = await Swal.fire({
    title: "¿Borrar este pedido?",
    text: "Si todavía no se entregó, el stock reservado se devuelve. Esta acción no se puede deshacer.",
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "Sí, borrar",
    cancelButtonText: "Volver"
  });
  if (!confirmation.isConfirmed) return;

  await DataService.deleteOrder(orderId);
  adminOrders = await DataService.getOrders();
  adminProducts = await DataService.getProducts();
  renderAdminOrders();
  renderAdminProductsCards();
  updateDashboardMetrics();
}

/* ==========================================================================
   3.5 RESUMEN DEL MES (ventas, pedidos y producto más vendido)
   ========================================================================== */
// Fecha del pedido: usa la fecha estándar si existe y, si no, la que está escrita como texto (dd/mm/aaaa)
function getOrderDate(order) {
  if (order.createdAt) {
    const parsed = new Date(order.createdAt);
    if (!isNaN(parsed)) return parsed;
  }
  const match = String(order.date || "").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return match ? new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1])) : null;
}

// Ventas = pedidos entregados del mes. Pedidos = todos los del mes menos los cancelados.
// Más vendido = el producto con más unidades en los pedidos del mes (sin cancelados).
function computeMonthlyStats(orders, now = new Date()) {
  const monthOrders = (orders || []).filter(order => {
    const date = getOrderDate(order);
    return date
      && date.getFullYear() === now.getFullYear()
      && date.getMonth() === now.getMonth()
      && order.status !== "Cancelado";
  });

  const sales = monthOrders
    .filter(order => order.status === "Entregado")
    .reduce((acc, order) => acc + Number(order.total || 0), 0);

  const unitsByProduct = {};
  monthOrders.forEach(order => {
    (order.items || []).forEach(item => {
      const key = item.productId !== undefined && item.productId !== null ? item.productId : item.title;
      if (!unitsByProduct[key]) unitsByProduct[key] = { title: item.title, units: 0 };
      unitsByProduct[key].units += Number(item.quantity || 0);
    });
  });

  const ranking = Object.values(unitsByProduct).sort((a, b) => b.units - a.units);
  return { sales, ordersCount: monthOrders.length, topProduct: ranking.length > 0 ? ranking[0] : null };
}

function renderMonthlyStats() {
  const stats = computeMonthlyStats(adminOrders);
  const currency = adminSettings.currency || "$";

  document.getElementById("statMonthSales").innerText = `${currency}${stats.sales.toLocaleString("es-AR")}`;
  document.getElementById("statMonthOrders").innerText = stats.ordersCount;
  document.getElementById("statTopProduct").innerText = stats.topProduct ? stats.topProduct.title : "Sin ventas";
  document.getElementById("statTopProductUnits").innerText = stats.topProduct
    ? `${stats.topProduct.units} ${stats.topProduct.units === 1 ? "unidad" : "unidades"}`
    : "Todavía no hay pedidos este mes";
}

/* ==========================================================================
   4. MODAL DE PRODUCTO Y GUARDADO GENERAL DE AJUSTES
   ========================================================================== */
function openProductModal(productId = null) {
  const selectCat = document.getElementById("prodCategory");
  selectCat.innerHTML = "";
  
  (adminSettings.categories || []).filter(c => c !== "Todos").forEach(c => {
    const opt = document.createElement("option");
    opt.value = c;
    opt.innerText = c;
    selectCat.appendChild(opt);
  });

  // Sugerencia dinámica de variantes según el rubro elegido
  document.getElementById("prodVariants").placeholder = adminSettings.variantPlaceholder || "Ej: Talle S, M, L";

  const preview = document.getElementById("imgPreview");
  document.getElementById("prodImageFile").value = "";

  if (productId) {
    const p = adminProducts.find(item => item.id === productId);
    document.getElementById("modalTitle").innerText = "Editar Producto";
    document.getElementById("prodId").value = p.id;
    document.getElementById("prodTitle").value = p.title || "";
    document.getElementById("prodCategory").value = p.category || "";
    document.getElementById("prodPrice").value = p.price || 0;
    document.getElementById("prodComparePrice").value = p.comparePrice || 0;
    document.getElementById("prodStock").value = p.stock || 0;
    document.getElementById("prodVariants").value = Array.isArray(p.variants) ? p.variants.join(", ") : "";
    document.getElementById("prodDesc").value = p.description || "";
    document.getElementById("prodImageUrl").value = p.image || "";
    if (p.image) {
      preview.src = p.image;
      preview.classList.remove("d-none");
    } else {
      preview.classList.add("d-none");
    }
  } else {
    document.getElementById("modalTitle").innerText = "Nuevo Producto";
    document.getElementById("productForm").reset();
    document.getElementById("prodId").value = "";
    document.getElementById("prodComparePrice").value = 0;
    document.getElementById("prodVariants").value = "";
    document.getElementById("prodImageUrl").value = "";
    preview.classList.add("d-none");
  }

  setupVariantEditor(productId ? adminProducts.find(item => item.id === productId) : null);

  productModalInstance.show();
}

/* ==========================================================================
   4.1 EDITOR DE TALLES Y COLORES CON STOCK PROPIO
   ========================================================================== */
const SIZE_PRESETS = {
  ropa: ["XS", "S", "M", "L", "XL", "XXL"],
  calzado: ["35", "36", "37", "38", "39", "40", "41", "42", "43", "44", "45"]
};

// Stock escrito en cada casillero, por etiqueta: así no se pierde al rearmar la grilla
let variantGridState = {};

// "a, b, c" -> ["a", "b", "c"] sin vacíos ni repetidos
function splitList(text) {
  return Array.from(new Set(String(text || "").split(",").map(item => item.trim()).filter(item => item !== "")));
}

function getEditorSizes() {
  const preset = document.getElementById("varPreset").value;
  if (preset === "custom") return splitList(document.getElementById("varCustomSizes").value);
  return SIZE_PRESETS[preset] || [];
}

function getEditorColors() {
  return splitList(document.getElementById("varColors").value);
}

function buildVariantLabel(size, color) {
  return size && color ? `${size} / ${color}` : (size || color);
}

// Todas las combinaciones talle x color que arma el editor
function buildVariantEntries() {
  const sizes = getEditorSizes();
  const colors = getEditorColors();
  if (sizes.length === 0 && colors.length === 0) return [];

  const entries = [];
  (colors.length > 0 ? colors : [""]).forEach(color => {
    (sizes.length > 0 ? sizes : [""]).forEach(size => {
      entries.push({ label: buildVariantLabel(size, color), size: size, color: color });
    });
  });
  return entries;
}

// Lista final para guardar: cada combinación con su stock
function collectVariantStock() {
  return buildVariantEntries().map(entry => ({
    label: entry.label,
    size: entry.size,
    color: entry.color,
    stock: Math.max(0, Math.floor(Number(variantGridState[entry.label]) || 0))
  }));
}

function updateVariantTotal() {
  const total = collectVariantStock().reduce((acc, entry) => acc + entry.stock, 0);
  document.getElementById("varTotalStock").innerText = total;
  return total;
}

// Dibuja la grilla: una fila por color y una columna por talle
function renderVariantGrid() {
  const preset = document.getElementById("varPreset").value;
  document.getElementById("varCustomWrapper").classList.toggle("d-none", preset !== "custom");

  const sizes = getEditorSizes();
  const colors = getEditorColors();
  const grid = document.getElementById("variantGrid");
  grid.innerHTML = "";

  const hasEntries = sizes.length > 0 || colors.length > 0;
  // Sin talles ni colores, el producto usa el stock simple de siempre
  document.getElementById("stockCol").classList.toggle("d-none", hasEntries);
  document.getElementById("prodStock").required = !hasEntries;

  if (!hasEntries) {
    grid.innerHTML = `<div class="small text-muted">Sin talles ni colores: se usa el stock simple de arriba.</div>`;
    updateVariantTotal();
    return;
  }

  const table = document.createElement("table");
  table.className = "table table-sm table-bordered align-middle text-center mb-0";

  const headRow = document.createElement("tr");
  headRow.appendChild(document.createElement("th"));
  (sizes.length > 0 ? sizes : ["Stock"]).forEach(size => {
    const th = document.createElement("th");
    th.className = "small";
    th.textContent = size;
    headRow.appendChild(th);
  });
  const thead = document.createElement("thead");
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  (colors.length > 0 ? colors : [""]).forEach(color => {
    const row = document.createElement("tr");
    const rowHead = document.createElement("th");
    rowHead.className = "small text-start";
    rowHead.textContent = color || "Todos";
    row.appendChild(rowHead);

    (sizes.length > 0 ? sizes : [""]).forEach(size => {
      const label = buildVariantLabel(size, color);
      const cell = document.createElement("td");
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.className = "form-control form-control-sm text-center px-1";
      input.style.minWidth = "52px";
      input.value = Number(variantGridState[label]) || 0;
      input.addEventListener("input", () => {
        variantGridState[label] = Number(input.value) || 0;
        updateVariantTotal();
      });
      cell.appendChild(input);
      row.appendChild(cell);
    });
    tbody.appendChild(row);
  });
  table.appendChild(tbody);
  grid.appendChild(table);

  updateVariantTotal();
}

// Prepara el editor al abrir el modal: activo solo si la tienda maneja talles y colores
function setupVariantEditor(product) {
  const enabled = isVariantStockEnabled(adminSettings);
  document.getElementById("variantMatrixBlock").classList.toggle("d-none", !enabled);
  document.getElementById("simpleVariantsBlock").classList.toggle("d-none", enabled);
  document.getElementById("varLegacyNote").classList.add("d-none");
  variantGridState = {};

  if (!enabled) {
    document.getElementById("stockCol").classList.remove("d-none");
    document.getElementById("prodStock").required = true;
    return;
  }

  const list = product ? getVariantStockList(product) : [];
  const presetSelect = document.getElementById("varPreset");
  const customInput = document.getElementById("varCustomSizes");
  const colorsInput = document.getElementById("varColors");
  customInput.value = "";
  colorsInput.value = "";

  if (list.length > 0) {
    // Producto que ya tiene stock por variante: se reconstruyen talles y colores
    const sizes = Array.from(new Set(list.map(v => v.size).filter(Boolean)));
    const colors = Array.from(new Set(list.map(v => v.color).filter(Boolean)));

    if (sizes.length === 0) {
      presetSelect.value = "none";
    } else if (JSON.stringify(sizes) === JSON.stringify(SIZE_PRESETS.ropa)) {
      presetSelect.value = "ropa";
    } else if (JSON.stringify(sizes) === JSON.stringify(SIZE_PRESETS.calzado)) {
      presetSelect.value = "calzado";
    } else {
      presetSelect.value = "custom";
      customInput.value = sizes.join(", ");
    }
    colorsInput.value = colors.join(", ");
    list.forEach(v => { variantGridState[v.label] = Number(v.stock) || 0; });
  } else if (product && Array.isArray(product.variants) && product.variants.length > 0) {
    // Producto viejo con opciones escritas a mano y un único stock general
    presetSelect.value = "custom";
    customInput.value = product.variants.join(", ");
    document.getElementById("varLegacyNote").classList.remove("d-none");
  } else if (product) {
    presetSelect.value = "none";
  } else {
    presetSelect.value = "ropa";
  }

  renderVariantGrid();
}

async function handleSaveProduct(e) {
  e.preventDefault();
  const btn = document.getElementById("btnSaveProduct");
  const btnLabel = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span> Guardando...`;

  try {
    // Talles y colores con stock propio (si la tienda los maneja)
    const matrixActive = isVariantStockEnabled(adminSettings);
    const variantEntries = matrixActive ? collectVariantStock() : [];
    const usesVariantStock = variantEntries.length > 0;
    const stockFromVariants = variantEntries.reduce((acc, entry) => acc + entry.stock, 0);

    if (usesVariantStock && stockFromVariants === 0) {
      const confirmation = await Swal.fire({
        icon: "warning",
        title: "Stock en 0",
        text: "Ninguna variante tiene stock, así que el producto figurará como agotado. ¿Guardar igual?",
        showCancelButton: true,
        confirmButtonText: "Sí, guardar",
        cancelButtonText: "Volver"
      });
      if (!confirmation.isConfirmed) return;
    }

    const fileInput = document.getElementById("prodImageFile");
    let imageUrl = document.getElementById("prodImageUrl").value;

    showSaveProgress("Guardando el producto...", fileInput.files.length > 0 ? "Subiendo la imagen..." : "Guardando...");

    if (fileInput.files.length > 0) {
      imageUrl = await DataService.uploadImage(fileInput.files[0]);
    } else if (!imageUrl) {
      imageUrl = "https://via.placeholder.com/600x500?text=Sin+Imagen";
    }

    const rawVariants = document.getElementById("prodVariants").value;
    const variantsArray = rawVariants.split(",").map(v => v.trim()).filter(v => v !== "");

    const idVal = document.getElementById("prodId").value;
    const productData = {
      id: idVal ? Number(idVal) : null,
      title: document.getElementById("prodTitle").value.trim(),
      category: document.getElementById("prodCategory").value,
      price: Number(document.getElementById("prodPrice").value),
      comparePrice: Number(document.getElementById("prodComparePrice").value || 0),
      stock: usesVariantStock ? stockFromVariants : Number(document.getElementById("prodStock").value),
      active: true,
      variants: usesVariantStock ? variantEntries.map(entry => entry.label) : (matrixActive ? [] : variantsArray),
      variantStock: usesVariantStock ? variantEntries : [],
      description: document.getElementById("prodDesc").value.trim(),
      image: imageUrl
    };

    updateSaveProgress(0, 0, "Guardando el producto...");
    await DataService.saveProduct(productData);
    adminProducts = (await DataService.getProducts()) || [];
    renderAdminProductsCards();
    updateDashboardMetrics();
    productModalInstance.hide();

    const missingColumns = DataService.lastSkippedColumns || [];
    if (missingColumns.length > 0) {
      Swal.fire({
        icon: "warning",
        title: "Guardado con avisos",
        text: `Estos datos no se guardaron porque faltan columnas en la tabla products de Supabase: ${missingColumns.join(", ")}. Ejecutá el SQL definitivo.`
      });
    } else {
      Swal.fire("Guardado", "Producto actualizado correctamente.", "success");
    }
  } catch (error) {
    console.error("Error capturado:", error);
    Swal.fire("Error al guardar", error.message, "error");
  } finally {
    btn.disabled = false;
    btn.innerHTML = btnLabel;
  }
}

async function removeProduct(id) {
  const res = await Swal.fire({
    title: "¿Eliminar producto?",
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "Sí, borrar",
    cancelButtonText: "Cancelar"
  });

  if (res.isConfirmed) {
    await DataService.deleteProduct(id);
    adminProducts = (await DataService.getProducts()) || [];
    renderAdminProductsCards();
    updateDashboardMetrics();
  }
}

/* ==========================================================================
   FOTOS DE CATEGORÍAS (carrusel de la tienda)
   ========================================================================== */
// Fotos ya guardadas (categoría -> URL) y fotos nuevas elegidas que se suben al guardar
let categoryImageState = {};
let categoryImageFiles = {};

// "A, B, C" -> ["A", "B", "C"]
function parseCategoriesText(rawText) {
  return String(rawText || "").split(",").map(category => category.trim()).filter(category => category !== "");
}

function getEditableCategories() {
  return parseCategoriesText(document.getElementById("confCategories").value).filter(category => category !== "Todos");
}

// Una fila por categoría, con miniatura, selector de foto y botón para quitarla
function renderCategoryImageRows() {
  const list = document.getElementById("categoryImagesList");
  list.innerHTML = "";

  const categories = getEditableCategories();
  if (categories.length === 0) {
    list.innerHTML = `<div class="small text-muted">Primero cargá tus categorías en la sección 2.</div>`;
    return;
  }

  categories.forEach(category => {
    const row = document.createElement("div");
    row.className = "d-flex align-items-center gap-2 border rounded-3 p-2 bg-light";

    const pendingFile = categoryImageFiles[category];
    const savedUrl = categoryImageState[category];
    let thumb;

    if (pendingFile || savedUrl) {
      thumb = document.createElement("img");
      thumb.className = "category-thumb";
      thumb.alt = category;
      thumb.src = pendingFile ? URL.createObjectURL(pendingFile) : optimizeImageUrl(savedUrl, 150);
    } else {
      thumb = document.createElement("div");
      thumb.className = "category-thumb category-thumb-empty";
      thumb.innerHTML = `<i class="bi bi-image"></i>`;
    }

    const body = document.createElement("div");
    body.className = "flex-grow-1 min-w-0";

    const name = document.createElement("div");
    name.className = "small fw-semibold text-truncate";
    name.textContent = category;

    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.className = "form-control form-control-sm mt-1";
    input.addEventListener("change", () => {
      if (input.files.length > 0) {
        categoryImageFiles[category] = input.files[0];
        renderCategoryImageRows();
      }
    });

    body.appendChild(name);
    body.appendChild(input);
    row.appendChild(thumb);
    row.appendChild(body);

    if (pendingFile || savedUrl) {
      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn btn-sm btn-outline-danger";
      removeBtn.title = "Quitar la foto";
      removeBtn.innerHTML = `<i class="bi bi-x-lg"></i>`;
      removeBtn.addEventListener("click", () => {
        delete categoryImageFiles[category];
        delete categoryImageState[category];
        renderCategoryImageRows();
      });
      row.appendChild(removeBtn);
    }

    list.appendChild(row);
  });
}

// Sube las fotos nuevas y devuelve { categoría: URL } solo con las categorías que existen y tienen foto
async function collectCategoryImages(uploaded) {
  const result = {};
  for (const category of getEditableCategories()) {
    if (categoryImageFiles[category]) {
      result[category] = (uploaded && uploaded.get(categoryImageFiles[category])) || await DataService.uploadImage(categoryImageFiles[category]);
    } else if (categoryImageState[category]) {
      result[category] = categoryImageState[category];
    }
  }
  return result;
}

/* ==========================================================================
   CARRUSEL DE OFERTAS (hasta 5 imágenes con título y destino opcionales)
   ========================================================================== */
const MAX_OFFER_SLIDES = 5;
let offerSlidesState = [];

function newOfferSlide() {
  return { image: "", file: null, title: "", targetType: "none", targetValue: "" };
}

function loadOfferSlidesState() {
  offerSlidesState = (adminSettings.offerSlides || []).map(slide => ({
    image: slide.image || "",
    file: null,
    title: slide.title || "",
    targetType: slide.targetType || "none",
    targetValue: slide.targetValue || ""
  }));
}

function moveOfferSlide(index, direction) {
  const target = index + direction;
  if (target < 0 || target >= offerSlidesState.length) return;
  [offerSlidesState[index], offerSlidesState[target]] = [offerSlidesState[target], offerSlidesState[index]];
  renderOfferSlideRows();
}

function buildOfferSlideRow(slide, index) {
  const card = document.createElement("div");
  card.className = "border rounded-3 p-2 bg-light";

  // Encabezado: número de imagen y botones para ordenar o quitar
  const head = document.createElement("div");
  head.className = "d-flex justify-content-between align-items-center mb-2";
  const label = document.createElement("span");
  label.className = "small fw-bold";
  label.textContent = `Imagen ${index + 1}`;
  const actions = document.createElement("div");
  actions.className = "d-flex gap-1";

  [
    ["bi-chevron-up", "Subir", () => moveOfferSlide(index, -1)],
    ["bi-chevron-down", "Bajar", () => moveOfferSlide(index, 1)],
    ["bi-x-lg", "Quitar", () => { offerSlidesState.splice(index, 1); renderOfferSlideRows(); }]
  ].forEach(([icon, title, handler]) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-sm btn-outline-secondary";
    btn.title = title;
    const iconEl = document.createElement("i");
    iconEl.className = `bi ${icon}`;
    btn.appendChild(iconEl);
    btn.addEventListener("click", handler);
    actions.appendChild(btn);
  });
  head.appendChild(label);
  head.appendChild(actions);
  card.appendChild(head);

  // Miniatura y selector de imagen
  const imageRow = document.createElement("div");
  imageRow.className = "d-flex align-items-center gap-2 mb-2";
  let thumb;
  if (slide.file || slide.image) {
    thumb = document.createElement("img");
    thumb.className = "offer-thumb";
    thumb.alt = `Imagen ${index + 1}`;
    thumb.src = slide.file ? URL.createObjectURL(slide.file) : optimizeImageUrl(slide.image, 300);
  } else {
    thumb = document.createElement("div");
    thumb.className = "offer-thumb offer-thumb-empty";
    thumb.innerHTML = `<i class="bi bi-image"></i>`;
  }
  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "image/*";
  fileInput.className = "form-control form-control-sm";
  fileInput.addEventListener("change", () => {
    if (fileInput.files.length > 0) {
      slide.file = fileInput.files[0];
      renderOfferSlideRows();
    }
  });
  imageRow.appendChild(thumb);
  imageRow.appendChild(fileInput);
  card.appendChild(imageRow);

  // Título corto (opcional)
  const titleInput = document.createElement("input");
  titleInput.type = "text";
  titleInput.maxLength = 60;
  titleInput.className = "form-control form-control-sm mb-2";
  titleInput.placeholder = "Título corto (opcional), ej: 2x1 en maquillaje";
  titleInput.value = slide.title;
  titleInput.addEventListener("input", () => { slide.title = titleInput.value; });
  card.appendChild(titleInput);

  // Qué pasa al tocar la imagen
  const targetRow = document.createElement("div");
  targetRow.className = "row g-2";

  const typeCol = document.createElement("div");
  typeCol.className = "col-5";
  const typeSelect = document.createElement("select");
  typeSelect.className = "form-select form-select-sm";
  [["none", "Sin enlace"], ["category", "Una categoría"], ["url", "Un enlace web"]].forEach(([value, text]) => {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = text;
    typeSelect.appendChild(option);
  });
  typeSelect.value = slide.targetType;
  typeSelect.addEventListener("change", () => {
    slide.targetType = typeSelect.value;
    slide.targetValue = slide.targetType === "category" ? (getEditableCategories()[0] || "") : "";
    renderOfferSlideRows();
  });
  typeCol.appendChild(typeSelect);
  targetRow.appendChild(typeCol);

  const valueCol = document.createElement("div");
  valueCol.className = "col-7";
  if (slide.targetType === "category") {
    const categorySelect = document.createElement("select");
    categorySelect.className = "form-select form-select-sm";
    getEditableCategories().forEach(category => {
      const option = document.createElement("option");
      option.value = category;
      option.textContent = category;
      categorySelect.appendChild(option);
    });
    categorySelect.value = slide.targetValue;
    categorySelect.addEventListener("change", () => { slide.targetValue = categorySelect.value; });
    valueCol.appendChild(categorySelect);
  } else if (slide.targetType === "url") {
    const urlInput = document.createElement("input");
    urlInput.type = "url";
    urlInput.className = "form-control form-control-sm";
    urlInput.placeholder = "https://...";
    urlInput.value = slide.targetValue;
    urlInput.addEventListener("input", () => { slide.targetValue = urlInput.value; });
    valueCol.appendChild(urlInput);
  }
  targetRow.appendChild(valueCol);
  card.appendChild(targetRow);

  return card;
}

function renderOfferSlideRows() {
  const list = document.getElementById("offerSlidesList");
  list.innerHTML = "";

  if (offerSlidesState.length === 0) {
    list.innerHTML = `<div class="small text-muted">Todavía no hay imágenes. Tocá "Agregar imagen".</div>`;
  }
  offerSlidesState.forEach((slide, index) => list.appendChild(buildOfferSlideRow(slide, index)));

  document.getElementById("btnAddOfferSlide").classList.toggle("d-none", offerSlidesState.length >= MAX_OFFER_SLIDES);
}

// Devuelve un mensaje si algún enlace o categoría elegida no es válido ("" si está todo bien)
function validateOfferSlides() {
  const categories = getEditableCategories();

  for (let i = 0; i < offerSlidesState.length; i++) {
    const slide = offerSlidesState[i];
    if (!slide.image && !slide.file) continue;   // sin imagen, la fila se ignora

    if (slide.targetType === "url" && !/^https?:\/\//i.test(slide.targetValue.trim())) {
      return `El enlace de la imagen ${i + 1} tiene que empezar con https://`;
    }
    if (slide.targetType === "category" && !categories.includes(slide.targetValue)) {
      return `La categoría elegida en la imagen ${i + 1} ya no existe. Elegí otra.`;
    }
  }
  return "";
}

// Sube las imágenes nuevas y devuelve la lista final lista para guardar
async function collectOfferSlides(uploaded) {
  const slides = [];

  for (const slide of offerSlidesState) {
    let image = slide.image;
    if (slide.file) image = (uploaded && uploaded.get(slide.file)) || await DataService.uploadImage(slide.file);
    if (!image) continue;

    slides.push({
      image: image,
      title: slide.title.trim(),
      targetType: slide.targetType,
      targetValue: slide.targetType === "none" ? "" : slide.targetValue.trim()
    });
  }
  return slides.slice(0, MAX_OFFER_SLIDES);
}

// Vista previa de la tipografía elegida (no cambia la fuente del panel)
function renderFontPreview() {
  const style = ensureFontLoaded(document.getElementById("confFontStyle").value);
  document.getElementById("fontPreviewTitle").style.fontFamily = `${style.title}, system-ui, sans-serif`;
  document.getElementById("fontPreviewText").style.fontFamily = `${style.text}, system-ui, sans-serif`;
}

function renderCartIconPreview() {
  const name = document.getElementById("confCartIcon").value;
  const preview = document.getElementById("cartIconPreview");
  preview.innerHTML = "";

  const icon = document.createElement(name ? "span" : "i");
  if (name) {
    icon.className = "material-symbols-outlined";
    icon.textContent = name;
  } else {
    icon.className = "bi bi-bag-plus";
  }
  preview.appendChild(icon);
}

// Las opciones de ícono cambian según el rubro guardado en la configuración
function refreshCartIconSelect() {
  const select = document.getElementById("confCartIcon");
  const options = getIconOptionsForIndustry(adminSettings.selectedIndustryId);
  ensureMaterialIcons(options.map(option => option.name));

  select.innerHTML = "";
  options.forEach(option => {
    const el = document.createElement("option");
    el.value = option.name;
    el.textContent = option.label;
    select.appendChild(el);
  });

  const saved = adminSettings.cartIcon || "";
  select.value = options.some(option => option.name === saved) ? saved : "";
  renderCartIconPreview();
}

// Convierte el texto del formulario ("Zona = precio", una por línea) en una lista de zonas
function parseShippingZones(rawText) {
  return rawText
    .split("\n")
    .map(line => line.trim())
    .filter(line => line !== "")
    .map(line => {
      const [name, price] = line.split("=").map(part => part.trim());
      return { name: name, price: Number(String(price || "").replace(/\D/g, "")) || 0 };
    })
    .filter(zone => zone.name !== "");
}

// Hace el camino inverso: lista de zonas -> texto para mostrar en el formulario
function formatShippingZones(zones) {
  return (zones || []).map(zone => `${zone.name} = ${zone.price}`).join("\n");
}

function fillSettingsForm() {
  document.getElementById("confName").value = adminSettings.storeName || "";
  document.getElementById("confSlogan").value = adminSettings.slogan || "";
  document.getElementById("confAnnouncement").value = adminSettings.announcement || "";
  document.getElementById("confWhatsapp").value = adminSettings.whatsapp || "";
  document.getElementById("confColor").value = adminSettings.primaryColor || "#000000";
  document.getElementById("confBannerUrl").value = adminSettings.bannerUrl || "";
  
  document.getElementById("confCategories").value = (adminSettings.categories || []).join(", ");
  categoryImageState = { ...(adminSettings.categoryImages || {}) };
  categoryImageFiles = {};
  renderCategoryImageRows();

  document.getElementById("confOffersEnabled").checked = adminSettings.offersCarouselEnabled === true;
  loadOfferSlidesState();
  renderOfferSlideRows();

  document.getElementById("confMpEnabled").checked = adminSettings.mpEnabled !== false;
  document.getElementById("confMpAlias").value = adminSettings.mpAliasOrLink || "";
  document.getElementById("confCouponCode").value = adminSettings.couponCode || "";
  document.getElementById("confCouponPercent").value = adminSettings.couponPercent || 0;

  document.getElementById("confShippingCost").value = adminSettings.shippingCost || 0;
  document.getElementById("confFreeThreshold").value = adminSettings.freeShippingThreshold || 0;
  document.getElementById("confDiscountPercent").value = adminSettings.transferDiscountPercent || 0;

  document.getElementById("confStoreOpen").checked = adminSettings.storeStatusOpen !== false;
  document.getElementById("confAboutUs").value = adminSettings.aboutUsText || "";
  document.getElementById("confAddress").value = adminSettings.businessAddress || "";
  document.getElementById("confHours").value = adminSettings.businessHours || "";
  document.getElementById("confInstagram").value = adminSettings.instagramUrl || "";
  document.getElementById("confFacebook").value = adminSettings.facebookUrl || "";

  document.getElementById("confCurrency").value = adminSettings.currency || "$";
  document.getElementById("confLogoUrl").value = adminSettings.logoUrl || "";

  document.getElementById("confCoordinateMode").checked = adminSettings.coordinateMode === true;
  document.getElementById("confPayCash").checked = adminSettings.payCashEnabled !== false;
  document.getElementById("confPayTransfer").checked = adminSettings.payTransferEnabled !== false;
  document.getElementById("confTransferDetails").value = adminSettings.transferDetails || "";
  document.getElementById("confPickupEnabled").checked = adminSettings.pickupEnabled !== false;
  document.getElementById("confDeliveryEnabled").checked = adminSettings.deliveryEnabled !== false;
  document.getElementById("confShippingZones").value = formatShippingZones(adminSettings.shippingZones);

  document.getElementById("confCouponStart").value = adminSettings.couponStart || "";
  document.getElementById("confCouponEnd").value = adminSettings.couponEnd || "";
  document.getElementById("confCouponMin").value = adminSettings.couponMinPurchase || 0;
  document.getElementById("confDiscountStart").value = adminSettings.discountStart || "";
  document.getElementById("confDiscountEnd").value = adminSettings.discountEnd || "";

  document.getElementById("confBenefit1Title").value = adminSettings.benefit1Title || "";
  document.getElementById("confBenefit1Desc").value = adminSettings.benefit1Desc || "";
  document.getElementById("confBenefit2Title").value = adminSettings.benefit2Title || "";
  document.getElementById("confBenefit2Desc").value = adminSettings.benefit2Desc || "";
  document.getElementById("confBenefit3Title").value = adminSettings.benefit3Title || "";
  document.getElementById("confBenefit3Desc").value = adminSettings.benefit3Desc || "";

  document.getElementById("confSellerName").value = adminSettings.sellerLegalName || "";
  document.getElementById("confSellerTaxId").value = adminSettings.sellerTaxId || "";
  document.getElementById("confSellerEmail").value = adminSettings.sellerEmail || "";
  document.getElementById("confTermsText").value = adminSettings.termsText || "";

  document.getElementById("confFontStyle").value = FONT_STYLES[adminSettings.fontStyle] ? adminSettings.fontStyle : "moderno";
  renderFontPreview();
  refreshCartIconSelect();
  document.getElementById("confVariantsEnabled").checked = isVariantStockEnabled(adminSettings);

  markSettingsClean();
}

/* ==========================================================================
   INDICADOR DE PROGRESO AL GUARDAR
   ========================================================================== */
// Ventana "Guardando..." con animación y barra de progreso. La reemplaza sola el siguiente aviso.
function showSaveProgress(title, text, startAtZero = false) {
  Swal.fire({
    title: title,
    html: `
      <p id="saveProgressText" class="small text-muted mb-2">${escapeHtml(text)}</p>
      <div class="progress" style="height: 10px;">
        <div id="saveProgressBar" class="progress-bar progress-bar-striped progress-bar-animated" role="progressbar" style="width: ${startAtZero ? 0 : 100}%"></div>
      </div>
      <p class="small text-muted mt-2 mb-0">Puede tardar unos segundos. No cierres la página.</p>
    `,
    allowOutsideClick: false,
    allowEscapeKey: false,
    showConfirmButton: false,
    didOpen: () => Swal.showLoading()
  });
}

// Con total > 0 la barra avanza según lo hecho; con total = 0 queda en movimiento (guardando, sin porcentaje)
function updateSaveProgress(done, total, text) {
  const label = document.getElementById("saveProgressText");
  const bar = document.getElementById("saveProgressBar");
  if (label) label.textContent = text;
  if (!bar) return;

  if (total > 0) {
    bar.style.width = `${Math.round((done / total) * 100)}%`;
    bar.classList.toggle("progress-bar-animated", done < total);
  } else {
    bar.style.width = "100%";
    bar.classList.add("progress-bar-animated");
  }
}

// Sube varias imágenes a la vez (de a 3) y avisa cuántas van. Devuelve un mapa archivo -> dirección.
async function uploadPendingFiles(files, onProgress) {
  const results = new Map();
  const queue = files.slice();
  let done = 0;

  async function worker() {
    while (queue.length > 0) {
      const file = queue.shift();
      results.set(file, await DataService.uploadImage(file));
      done++;
      if (onProgress) onProgress(done, files.length);
    }
  }

  await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
  return results;
}

async function handleSaveSettings(e) {
  e.preventDefault();

  const offersError = validateOfferSlides();
  if (offersError) {
    Swal.fire("Revisá el carrusel de ofertas", offersError, "warning");
    return;
  }

  // El botón avisa que está trabajando y no se puede apretar dos veces
  const saveBtn = document.getElementById("btnSaveConfig");
  const saveBtnLabel = saveBtn.innerHTML;
  saveBtn.disabled = true;
  saveBtn.innerHTML = `<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span> Guardando...`;

  try {
    let bannerUrl = document.getElementById("confBannerUrl").value;
    const bannerFile = document.getElementById("confBannerFile");
    let logoUrl = document.getElementById("confLogoUrl").value;
    const logoFile = document.getElementById("confLogoFile");

    // Todas las fotos nuevas se suben juntas (de a 3 por vez), mostrando cuántas van
    const pendingFiles = [];
    if (bannerFile.files.length > 0) pendingFiles.push(bannerFile.files[0]);
    if (logoFile.files.length > 0) pendingFiles.push(logoFile.files[0]);
    getEditableCategories().forEach(category => {
      if (categoryImageFiles[category]) pendingFiles.push(categoryImageFiles[category]);
    });
    offerSlidesState.forEach(slide => {
      if (slide.file) pendingFiles.push(slide.file);
    });

    showSaveProgress(
      "Guardando los ajustes...",
      pendingFiles.length > 0 ? `Subiendo imágenes: 0 de ${pendingFiles.length}` : "Guardando la configuración...",
      pendingFiles.length > 0
    );

    const uploaded = await uploadPendingFiles(pendingFiles, (done, total) => {
      updateSaveProgress(done, total, `Subiendo imágenes: ${done} de ${total}`);
    });

    if (bannerFile.files.length > 0) bannerUrl = uploaded.get(bannerFile.files[0]);
    if (logoFile.files.length > 0) logoUrl = uploaded.get(logoFile.files[0]);
    const categoryImages = await collectCategoryImages(uploaded);
    const offerSlides = await collectOfferSlides(uploaded);

    // Las fotos ya están subidas: queda guardar los datos
    updateSaveProgress(0, 0, "Guardando la configuración...");

    const rawCategories = document.getElementById("confCategories").value;
    const categoriesArray = rawCategories.split(",").map(c => c.trim()).filter(c => c !== "");
    if (!categoriesArray.includes("Todos")) categoriesArray.unshift("Todos");

    const updated = {
      ...adminSettings,
      wizardCompleted: true,
      storeName: document.getElementById("confName").value.trim(),
      slogan: document.getElementById("confSlogan").value.trim(),
      announcement: document.getElementById("confAnnouncement").value.trim(),
      whatsapp: document.getElementById("confWhatsapp").value.trim(),
      primaryColor: document.getElementById("confColor").value,
      bannerUrl: bannerUrl,
      categories: categoriesArray,
      mpEnabled: document.getElementById("confMpEnabled").checked,
      mpAliasOrLink: document.getElementById("confMpAlias").value.trim(),
      couponCode: document.getElementById("confCouponCode").value.trim().toUpperCase(),
      couponPercent: Number(document.getElementById("confCouponPercent").value || 0),
      shippingCost: Number(document.getElementById("confShippingCost").value || 0),
      freeShippingThreshold: Number(document.getElementById("confFreeThreshold").value || 0),
      transferDiscountPercent: Number(document.getElementById("confDiscountPercent").value || 0),
      storeStatusOpen: document.getElementById("confStoreOpen").checked,
      aboutUsText: document.getElementById("confAboutUs").value.trim(),
      businessAddress: document.getElementById("confAddress").value.trim(),
      businessHours: document.getElementById("confHours").value.trim(),
      instagramUrl: document.getElementById("confInstagram").value.trim(),
      facebookUrl: document.getElementById("confFacebook").value.trim(),
      currency: document.getElementById("confCurrency").value.trim() || "$",
      logoUrl: logoUrl,
      coordinateMode: document.getElementById("confCoordinateMode").checked,
      payCashEnabled: document.getElementById("confPayCash").checked,
      payTransferEnabled: document.getElementById("confPayTransfer").checked,
      transferDetails: document.getElementById("confTransferDetails").value.trim(),
      pickupEnabled: document.getElementById("confPickupEnabled").checked,
      deliveryEnabled: document.getElementById("confDeliveryEnabled").checked,
      shippingZones: parseShippingZones(document.getElementById("confShippingZones").value),
      couponStart: document.getElementById("confCouponStart").value,
      couponEnd: document.getElementById("confCouponEnd").value,
      couponMinPurchase: Number(document.getElementById("confCouponMin").value || 0),
      discountStart: document.getElementById("confDiscountStart").value,
      discountEnd: document.getElementById("confDiscountEnd").value,
      benefit1Title: document.getElementById("confBenefit1Title").value.trim(),
      benefit1Desc: document.getElementById("confBenefit1Desc").value.trim(),
      benefit2Title: document.getElementById("confBenefit2Title").value.trim(),
      benefit2Desc: document.getElementById("confBenefit2Desc").value.trim(),
      benefit3Title: document.getElementById("confBenefit3Title").value.trim(),
      benefit3Desc: document.getElementById("confBenefit3Desc").value.trim(),
      sellerLegalName: document.getElementById("confSellerName").value.trim(),
      sellerTaxId: document.getElementById("confSellerTaxId").value.trim(),
      sellerEmail: document.getElementById("confSellerEmail").value.trim(),
      termsText: document.getElementById("confTermsText").value.trim(),
      fontStyle: document.getElementById("confFontStyle").value,
      cartIcon: document.getElementById("confCartIcon").value,
      variantsEnabled: document.getElementById("confVariantsEnabled").checked,
      categoryImages: categoryImages,
      offersCarouselEnabled: document.getElementById("confOffersEnabled").checked,
      offerSlides: offerSlides
    };

    const saved = await DataService.saveSettings(updated);
    if (saved === false) {
      Swal.fire("No se pudo guardar", "Hubo un problema al guardar en la base de datos. Abrí la consola del navegador (F12) para ver el detalle.", "error");
      return;
    }

    adminSettings = updated;
    markSettingsClean();
    categoryImageState = { ...categoryImages };
    categoryImageFiles = {};
    renderCategoryImageRows();
    offerSlidesState = offerSlides.map(slide => ({ ...slide, file: null }));
    renderOfferSlideRows();
    updateDashboardMetrics();

    // Si faltan columnas en Supabase, lo avisamos en lugar de decir que todo se guardó
    const missingColumns = DataService.lastSkippedColumns || [];
    if (missingColumns.length > 0) {
      Swal.fire({
        icon: "warning",
        title: "Guardado con avisos",
        text: `Estas opciones no se guardaron porque faltan columnas en la tabla settings de Supabase: ${missingColumns.join(", ")}. Ejecutá el SQL de columnas nuevas y volvé a guardar.`
      });
      return;
    }

    Swal.fire("Ajustes guardados", "Toda la configuración ya se actualizó en la tienda.", "success");
  } catch (error) {
    console.error("Error al guardar los ajustes:", error);
    Swal.fire("No se pudo guardar", `Hubo un problema al subir las imágenes o guardar los datos (${error.message}). Probá de nuevo.`, "error");
  } finally {
    saveBtn.disabled = false;
    saveBtn.innerHTML = saveBtnLabel;
  }
}