// Simple localStorage-based inventory control for GitHub Pages
// Data model
const API_URL = "https://script.google.com/macros/s/AKfycbyIgC2KblHYyf69uG4n2QHOOVaWwA1dQRiHLaDfSgGSyqrw8fQj_df9tGWl_WVrxp3-Zw/exec"; // Apps Script Web App
const API_TOKEN = ""; // opcional: preencha se usar TOKEN no Apps Script
const STORAGE_KEYS = {
  products: "inv_products_v1",
  movements: "inv_movements_v1",
  settings: "inv_settings_v1"
};

/** @typedef {{id:string,name:string,classe:string,quantidade:number,value:number,createdAt:number}} Product */
/** @typedef {{date:number,productId:string,productName:string,classe:string,type:'saida',quantity:number,value:number,obs?:string}} Movement */

const state = {
  products: /** @type {Product[]} */ ([]),
  movements: /** @type {Movement[]} */ ([]),
  settings: { theme: "dark" }
};

// Utils
const $ = (sel, root=document) => root.querySelector(sel);
const $$ = (sel, root=document) => Array.from(root.querySelectorAll(sel));
const fmtBRL = (v) => (v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const fmtDate = (ts) => new Date(ts).toLocaleString('pt-BR');
const fmtDateOnly = (ts)=>{
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,'0');
  const day = String(d.getDate()).padStart(2,'0');
  return `${day}/${m}/${y}`;
};
const fmtMoneyMaskFromNumber = (num)=>{
  const n = Number(num)||0;
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
const parseMoney = (str)=>{
  const cleaned = String(str||'')
    .replace(/[^\d,\.]/g,'')   // keep digits, comma, dot
    .replace(/\./g,'')           // remove thousand separators
    .replace(',', '.');           // decimal comma -> dot
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : NaN;
};

function save(){
  localStorage.setItem(STORAGE_KEYS.products, JSON.stringify(state.products));
  localStorage.setItem(STORAGE_KEYS.movements, JSON.stringify(state.movements));
  localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(state.settings));
}
async function remoteGetAll(){
  try{
    const res = await fetch(`${API_URL}?all=1`);
    if(!res.ok) throw new Error('remote get');
    const json = await res.json();
    // Casos aceitos: {products:[],movements:[]} ou [] (produtos) ou string JSON
    if(Array.isArray(json)){
      return { products: json, movements: [] };
    }
    if(json && typeof json === 'object' && (Array.isArray(json.products) || Array.isArray(json.movements))){
      return { products: json.products||[], movements: json.movements||[] };
    }
    if(typeof json === 'string'){
      const data = JSON.parse(json);
      if(Array.isArray(data)) return { products: data, movements: [] };
      if(data && typeof data==='object') return { products: data.products||[], movements: data.movements||[] };
    }
  }catch(err){ console.warn('remoteGetAll error', err); }
  return null;
}
async function remotePost(key, value){
  // tenta POST; se a WebApp estiver com GET de teste, faz fallback para ?set=
  try{
    const body = { key, value };
    if(API_TOKEN) body.token = API_TOKEN;
    const res = await fetch(API_URL, { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body)});
    if(res.ok) return true;
    throw new Error('post not ok');
  }catch(err){
    console.warn('remotePost error, trying GET fallback', key, err);
    try{
      const v = encodeURIComponent(JSON.stringify(value));
      const url = `${API_URL}?set=${encodeURIComponent(key)}&value=${v}${API_TOKEN?`&token=${encodeURIComponent(API_TOKEN)}`:''}`;
      const res2 = await fetch(url, { method:'GET' });
      return res2.ok;
    }catch(e){ console.warn('remote GET fallback failed', key, e); return false; }
  }
}
function persistAll(){
  save();
  remotePost('products', state.products);
  remotePost('movements', state.movements);
}
function load(){
  try{ state.products = JSON.parse(localStorage.getItem(STORAGE_KEYS.products)||"[]"); }catch{ state.products=[] }
  try{ state.movements = JSON.parse(localStorage.getItem(STORAGE_KEYS.movements)||"[]"); }catch{ state.movements=[] }
  try{ state.settings = Object.assign({theme:"dark"}, JSON.parse(localStorage.getItem(STORAGE_KEYS.settings)||"{}")); }catch{ state.settings={theme:"dark"} }
}

function applyTheme(){
  document.documentElement.setAttribute('data-theme', state.settings.theme === 'light' ? 'light' : 'dark');
}

// Stock calculation based on base quantity plus movements
function computeStock(productId){
  const p = state.products.find(x=>x.id===productId);
  if(!p) return 0;
  let stock = Number(p.quantidade)||0;
  for(const m of state.movements){
    if(m.productId!==productId) continue;
    stock += (m.type==='entrada' ? 1 : -1) * m.quantity;
  }
  return stock;
}

function startOfPeriod(ts, period){
  const d = new Date(ts);
  if(period==='dia'){
    d.setHours(0,0,0,0);
  } else if(period==='semana'){
    const day = d.getDay(); // 0 domingo
    const diff = (day+6)%7; // segunda como início
    d.setHours(0,0,0,0);
    d.setDate(d.getDate()-diff);
  } else if(period==='mes'){
    d.setDate(1); d.setHours(0,0,0,0);
  } else if(period==='ano'){
    d.setMonth(0,1); d.setHours(0,0,0,0);
  } else {
    return 0; // total
  }
  return d.getTime();
}

function computeKPIs(){
  const estoqueAtivos = state.products.filter(p=> computeStock(p.id) > 0);
  const totalProdutosAtivos = estoqueAtivos.length;
  const estoque = state.products.reduce((sum,p)=> sum + computeStock(p.id), 0);
  $('#kpiProdutos').textContent = String(totalProdutosAtivos);
  $('#kpiEstoque').textContent = String(estoque);

  const period = $('#periodSelect')?.value || 'mes';
  const now = Date.now();
  const start = startOfPeriod(now, period);

  // Entrada: soma de (quantidade * valor de entrada) dos produtos criados no período
  const entrada = state.products
    .filter(p=> (p.createdAt||0) >= start)
    .reduce((sum,p)=> sum + (Number(p.quantidade)||0) * (Number(p.value)||0), 0);
  // Saída: soma de (quantidade * valor de venda) dos movimentos no período
  const saida = state.movements
    .filter(m=> m.date >= start)
    .reduce((sum,m)=> sum + (Number(m.quantity)||0) * (Number(m.value)||0), 0);
  const faturamento = saida;
  const lucro = saida - entrada;
  const margem = faturamento>0 ? (lucro/faturamento)*100 : 0;

  $('#kpiEntrada').textContent = entrada.toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2});
  $('#kpiSaida').textContent = saida.toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2});
  $('#kpiFaturamento').textContent = faturamento.toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2});
  $('#kpiLucro').textContent = lucro.toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2});
  $('#kpiMargem').textContent = `${margem.toFixed(1)}%`;
}

// Rendering tables
function renderProductsTable(){
  const tbody = document.querySelector('#prodTable tbody');
  if(!tbody) return;
  tbody.innerHTML = '';
  const termRaw = (document.getElementById('searchProdBarcode')?.value||'').trim();
  const rowsAll = state.products.slice().sort((a,b)=> (b.createdAt||0)-(a.createdAt||0));
  const rows = rowsAll.filter(p=>{
    if(!termRaw) return true;
    // filtro por nome exato (via datalist) ou por substring em código
    const nameMatch = p.name && p.name.toLowerCase() === termRaw.toLowerCase();
    const codeMatch = String(p.id||'').includes(termRaw);
    return nameMatch || codeMatch;
  });
  for(const p of rows){
    const tr = document.createElement('tr');
    const stock = computeStock(p.id);
    const canDelete = stock===0;
    if(stock<=0){ tr.classList.add('out-of-stock'); }
    tr.innerHTML = `
      <td class="code-cell" title="${p.id}">${p.id}</td>
      <td>${p.name}</td>
      <td>${p.classe||''}</td>
      <td>${fmtBRL(p.value)}</td>
      <td><span class="badge ${stock>0?'success':'danger'}">${stock}</span></td>
      <td>
        <button class="secondary" data-edit-prod="${p.id}">Editar</button>
        ${canDelete?`<button class="danger" data-del-prod="${p.id}">Remover</button>`:'—'}
      </td>`;
    tbody.appendChild(tr);
  }
}

function renderMovementsTable(targetTableId='movTable2'){
  const tbody = document.querySelector(`#${targetTableId} tbody`);
  if(!tbody) return;
  tbody.innerHTML = '';
  const rows = state.movements.map((m,i)=> ({...m, index:i}))
    .sort((a,b)=> b.date-a.date);
  for(const r of rows){
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${fmtDateOnly(r.date)}</td>
      <td>${r.productName}</td>
      <td class="code-cell" title="${r.productId}">${r.productId}</td>
      <td>${r.classe||''}</td>
      <td>${r.quantity}</td>
      <td>${fmtBRL(r.value)}</td>
      <td>${r.obs||''}</td>
      <td>
        <button class="secondary" data-edit-mov="${r.index}">Editar</button>
        <button class="danger" data-del-mov="${r.index}">Excluir</button>
      </td>`;
    tbody.appendChild(tr);
  }
}

function renderMovementsDashboard(){
  const tbody = document.querySelector('#movTable tbody');
  if(!tbody) return;
  tbody.innerHTML = '';
  const fromEl = document.getElementById('movDateFrom');
  const toEl = document.getElementById('movDateTo');
  let fromTs = 0, toTs = Infinity;
  if(fromEl && fromEl.value){
    const d = new Date(fromEl.value + 'T00:00:00');
    fromTs = d.getTime();
  }
  if(toEl && toEl.value){
    const d = new Date(toEl.value + 'T23:59:59');
    toTs = d.getTime();
  }
  const rows = state.movements
    .filter(m=> m.date>=fromTs && m.date<=toTs)
    .sort((a,b)=> b.date-a.date)
    .slice(0,50);
  for(const r of rows){
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${fmtDateOnly(r.date)}</td>
      <td>${r.productName}</td>
      <td class="code-cell" title="${r.productId}">${r.productId}</td>
      <td>${r.classe||''}</td>
      <td>${r.quantity}</td>
      <td>${fmtBRL(r.value)}</td>
      <td>${r.obs||''}</td>`;
    tbody.appendChild(tr);
  }
}

// Handlers
function resetProductForm(){
  $('#productForm').reset();
  $('#editingProductIndex').value = '';
  $('#saveProductBtn').textContent = 'Salvar produto';
}
function resetMovementForm(){
  $('#movForm').reset();
  $('#editingMovIndex').value = '';
  $('#saveMovBtn').textContent = 'Lançar';
}

function populateProductSelect(){
  const sel = $('#movProd');
  sel.innerHTML='';
  for(const p of state.products){
    const opt = document.createElement('option');
    const stock = computeStock(p.id);
    const label = stock<=0 ? `${p.name} (${p.id}) — ESGOTADO` : `${p.name} (${p.id})`;
    opt.value = p.id; opt.textContent = label;
    if(stock<=0) opt.disabled = true;
    sel.appendChild(opt);
  }
}

function populateProductNameDatalist(){
  const dl = document.getElementById('prodNames');
  if(!dl) return;
  dl.innerHTML='';
  const seen = new Set();
  for(const p of state.products){
    const name = (p.name||'').trim();
    if(!name || seen.has(name)) continue;
    const opt = document.createElement('option');
    opt.value = name; dl.appendChild(opt); seen.add(name);
  }
}

function onSubmitProduct(e){
  e.preventDefault();
  const id = $('#prodId').value.replace(/\D+/g,'').trim();
  $('#prodId').value = id;
  if(!/^\d+$/.test(id)) return alert('Código de barras: use apenas números.');
  const name = $('#prodName').value.trim();
  const classe = $('#prodClasse').value.trim();
  const quantidadeStr = $('#prodQtd').value.replace(/\D+/g,'');
  $('#prodQtd').value = quantidadeStr;
  const quantidade = Number(quantidadeStr);
  const value = parseMoney($('#prodValor').value);

  if(!id || !name) return alert('Preencha ID e Nome.');
  if(!Number.isInteger(quantidade) || quantidade<1) return alert('Quantidade deve ser inteiro >= 1.');
  if(Number.isNaN(value) || value<=0) return alert('Valor de entrada deve ser > 0.');

  const editingIndexStr = $('#editingProductIndex').value;
  if(editingIndexStr !== ''){
    const idx = Number(editingIndexStr);
    if(idx>=0 && state.products[idx]){
      const existsIdx = state.products.findIndex(p=>p.id===id && state.products.indexOf(p)!==idx);
      if(existsIdx!==-1) return alert('Já existe um produto com este código.');
      state.products[idx] = { ...state.products[idx], id, name, classe, quantidade, value };
      persistAll();
      populateProductSelect();
      renderProductsTable();
      renderMovementsDashboard();
      computeKPIs();
      resetProductForm();
      return;
    }
  }
  const existingIndex = state.products.findIndex(p=>p.id===id);
  if(existingIndex!==-1) return alert('Já existe um produto com este código.');
  state.products.push({ id, name, classe, quantidade, value, createdAt: Date.now() });
  persistAll();
  populateProductSelect();
  renderProductsTable();
  renderMovementsDashboard();
  computeKPIs();
  resetProductForm();
}

// Produtos agora apenas cria; nenhuma lista/edição necessária

function onSubmitMovement(e){
  e.preventDefault();
  const productId = $('#movProd').value;
  const p = state.products.find(x=>x.id===productId);
  if(!p) return alert('Selecione um produto.');
  const type = 'saida';
  const quantityStr = $('#movQtd').value.replace(/\D+/g,'');
  $('#movQtd').value = quantityStr;
  const quantity = Number(quantityStr);
  const value = parseMoney($('#movValor').value);
  const obs = ($('#movDest')?.value || '').trim();
  if(!Number.isInteger(quantity) || quantity<1) return alert('Quantidade deve ser inteiro >= 1.');
  if(Number.isNaN(value) || value<=0) return alert('Valor de venda deve ser > 0.');
  const currentStock = computeStock(productId);
  if(quantity>currentStock){
    return alert(`Quantidade solicitada maior que estoque. Disponível: ${currentStock}.`);
  }

  const editing = $('#editingMovIndex').value !== '';
  if(editing){
    const idx = Number($('#editingMovIndex').value);
    const old = state.movements[idx];
    if(!old) return alert('Movimento não encontrado.');
    state.movements[idx] = { ...old, productId, productName:p.name, classe:p.classe, type, quantity, value, obs };
  } else {
    const m = { date: Date.now(), productId, productName: p.name, classe: p.classe, type, quantity, value, obs };
    state.movements.push(m);
  }
  persistAll();
  renderMovementsDashboard();
  renderMovementsTable('movTable2');
  renderProductsTable();
  computeKPIs();
  resetMovementForm();
  const afterStock = computeStock(productId);
  if(afterStock===0){
    alert(`Produto ${p.name} (${p.id}) esgotado.`);
  }
}

function onClickMovementsTable(e){
  const btn = e.target.closest('button');
  if(!btn) return;
  const idxAttr = btn.getAttribute('data-edit-mov')||btn.getAttribute('data-del-mov');
  if(idxAttr==null) return;
  const idx = Number(idxAttr);
  if(btn.hasAttribute('data-edit-mov')){
    const m = state.movements[idx];
    if(!m) return;
    // preencher selects
    const sel = document.getElementById('editMovProd');
    sel.innerHTML='';
    for(const p of state.products){
      const opt = document.createElement('option');
      opt.value = p.id; opt.textContent = `${p.name} (${p.id})`;
      sel.appendChild(opt);
    }
    document.getElementById('editMovProd').value = m.productId;
    document.getElementById('editMovQtd').value = String(m.quantity);
    document.getElementById('editMovValor').value = fmtMoneyMaskFromNumber(m.value||0);
    document.getElementById('editMovDest').value = m.obs||'';
    document.getElementById('editMovementIndex').value = String(idx);
    openModal('movementModal');
  }
  if(btn.hasAttribute('data-del-mov')){
    if(!confirm('Excluir este movimento?')) return;
    state.movements.splice(idx,1);
    persistAll();
    renderMovementsDashboard();
    renderMovementsTable('movTable2');
    renderProductsTable();
    computeKPIs();
  }
}

function onClickProducts(e){
  const btn = e.target.closest('button');
  if(!btn) return;
  if(btn.hasAttribute('data-edit-prod')){
    const id = btn.getAttribute('data-edit-prod');
    const p = state.products.find(x=>x.id===id);
    if(!p) return;
    document.getElementById('editProdId').value = p.id;
    document.getElementById('editProdName').value = p.name;
    document.getElementById('editProdClasse').value = p.classe||'';
    document.getElementById('editProdQtd').value = String(p.quantidade||'');
    document.getElementById('editProdValor').value = fmtMoneyMaskFromNumber(p.value||0);
    document.getElementById('editProductIndex').value = String(state.products.findIndex(x=>x.id===id));
    openModal('productModal');
    return;
  }
  if(btn.hasAttribute('data-del-prod')){
    const id = btn.getAttribute('data-del-prod');
    const stock = computeStock(id);
    if(stock!==0){
      return alert('Só é possível remover quando o estoque está esgotado.');
    }
    if(!confirm('Remover produto do estoque? Esta ação também removerá os movimentos deste produto.')) return;
    const idx = state.products.findIndex(p=>p.id===id);
    if(idx!==-1){
      state.products.splice(idx,1);
      // remove movimentos relacionados
      state.movements = state.movements.filter(m=> m.productId !== id);
      persistAll();
      populateProductSelect();
      populateProductNameDatalist();
      renderProductsTable();
      renderMovementsDashboard();
      renderMovementsTable('movTable2');
      computeKPIs();
    }
    return;
  }
}

// Sorting state
function installSorting(){}

// Search
function installSearch(){
  const input = document.getElementById('searchProdBarcode');
  if(input){
    input.addEventListener('input', ()=>{
      renderProductsTable();
    });
  }
}

// CSV
function toCSV(rows, headers){
  const csvRows = [headers.join(',')];
  for(const r of rows){
    const vals = headers.map(h=>{
      let v = r[h];
      if(v==null) v='';
      const s = String(v).replaceAll('"','""');
      return `"${s}"`;
    });
    csvRows.push(vals.join(','));
  }
  return csvRows.join('\n');
}
function download(filename, content){
  const blob = new Blob([content], {type:'text/csv;charset=utf-8;'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
function parseCSV(text){
  const lines = text.split(/\r?\n/).filter(Boolean);
  if(lines.length===0) return {headers:[], rows:[]};
  const headers = lines[0].split(',').map(h=>h.replace(/^"|"$/g,''));
  const rows = lines.slice(1).map(line=>{
    const cols = [];
    let cur=''; let inside=false;
    for(let i=0;i<line.length;i++){
      const ch = line[i];
      if(ch==='"'){
        if(inside && line[i+1]==='"'){ cur+='"'; i++; }
        else inside = !inside;
      } else if(ch===',' && !inside){ cols.push(cur); cur=''; }
      else cur+=ch;
    }
    cols.push(cur);
    const obj={};
    headers.forEach((h,idx)=> obj[h]=cols[idx]?.replace(/^"|"$/g,'') ?? '');
    return obj;
  });
  return {headers, rows};
}

function installCSV(){
  $('#exportProducts').addEventListener('click', ()=>{
    const rows = state.products.map(p=> ({id:p.id,name:p.name,classe:p.classe,quantidade:p.quantidade,value:p.value,createdAt:p.createdAt||0}));
    download('produtos.csv', toCSV(rows, ['id','name','classe','quantidade','value','createdAt']));
  });
  $('#exportMovements').addEventListener('click', ()=>{
    const rows = state.movements;
    download('movimentos.csv', toCSV(rows, ['date','productId','productName','classe','type','quantity','value','obs']));
  });
  $('#importProducts').addEventListener('change', async (e)=>{
    const file = e.target.files[0]; if(!file) return;
    const text = await file.text();
    const {rows} = parseCSV(text);
    for(const r of rows){
      if(!r.id || !r.name) continue;
      const idx = state.products.findIndex(p=>p.id===r.id);
      const prod = {
        id: String(r.id).trim(),
        name: String(r.name).trim(),
        classe: String(r.classe||'').trim(),
        quantidade: Number(r.quantidade)||0,
        value: Number(r.value)||0,
        createdAt: Number(r.createdAt)||Date.now()
      };
      if(idx===-1) state.products.push(prod); else state.products[idx]=prod;
    }
    persistAll(); populateProductSelect(); renderProductsTable(); renderMovementsDashboard(); computeKPIs();
    e.target.value='';
  });
  $('#importMovements').addEventListener('change', async (e)=>{
    const file = e.target.files[0]; if(!file) return;
    const text = await file.text();
    const {rows} = parseCSV(text);
    for(const r of rows){
      if(!r.productId || !r.type) continue;
      const p = state.products.find(x=>x.id===String(r.productId));
      const m = {
        date: Number(r.date)||Date.now(),
        productId: String(r.productId),
        productName: p?.name || String(r.productName||''),
        classe: p?.classe || String(r.classe||''),
        type: String(r.type)==='entrada'?'entrada':'saida',
        quantity: Number(r.quantity)||0,
        value: Number(r.value)||0,
        obs: String(r.obs||'')
      };
      state.movements.push(m);
    }
    persistAll(); renderMovementsDashboard(); renderMovementsTable('movTable2'); renderProductsTable(); computeKPIs();
    e.target.value='';
  });
}

// Tabs
function installTabs(){
  const updateContainerWidthForTab = (tab)=>{
    const container = document.querySelector('.container');
    if(!container) return;
    if(tab === 'movimentos') container.classList.add('wide-mov');
    else container.classList.remove('wide-mov');
  };
  $$('.tab').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      $$('.tab').forEach(b=> b.classList.remove('active'));
      btn.classList.add('active');
      const tab = btn.getAttribute('data-tab');
      $$('.tab-panel').forEach(p=> p.classList.remove('active'));
      document.getElementById(tab).classList.add('active');
      updateContainerWidthForTab(tab);
    });
  });
  // set initial state
  const current = document.querySelector('.tab.active')?.getAttribute('data-tab') || 'dashboard';
  updateContainerWidthForTab(current);
}

function installThemeToggle(){
  applyTheme();
  $('#toggleThemeBtn').addEventListener('click', ()=>{
    state.settings.theme = state.settings.theme==='light' ? 'dark' : 'light';
    applyTheme(); save();
  });
}

function installInputGuards(){
  const allowDigitsOnly = (el)=>{
    if(!el) return;
    el.addEventListener('keydown', (e)=>{
      const allowed = ['Backspace','Delete','ArrowLeft','ArrowRight','Tab','Home','End'];
      if(e.ctrlKey||e.metaKey) return;
      if(allowed.includes(e.key)) return;
      if(!/^\d$/.test(e.key)) e.preventDefault();
    });
    el.addEventListener('input', (e)=>{
      const v = e.target.value.replace(/\D+/g,'');
      if(v !== e.target.value) e.target.value = v;
    });
  };
  const autoMoney = (el)=>{
    if(!el) return;
    const format = (digits)=>{
      digits = digits.replace(/\D/g,'');
      if(digits.length===0) return '';
      if(digits.length===1) return '0,0'+digits;
      if(digits.length===2) return '0,'+digits;
      const int = digits.slice(0,-2);
      const dec = digits.slice(-2);
      return Number(int).toLocaleString('pt-BR') + ',' + dec;
    };
    el.addEventListener('input', (e)=>{
      const digits = e.target.value.replace(/\D/g,'');
      e.target.value = format(digits);
    });
    el.addEventListener('blur', (e)=>{
      if(!e.target.value) return;
      const digits = e.target.value.replace(/\D/g,'');
      e.target.value = format(digits);
    });
  };

  // create modal inputs
  allowDigitsOnly(document.getElementById('newProdId'));
  allowDigitsOnly(document.getElementById('newProdQtd'));
  autoMoney(document.getElementById('newProdValor'));

  // existing inputs
  allowDigitsOnly(document.getElementById('prodId'));
  allowDigitsOnly(document.getElementById('prodQtd'));
  allowDigitsOnly(document.getElementById('movQtd'));
  autoMoney(document.getElementById('prodValor'));
  autoMoney(document.getElementById('movValor'));
  autoMoney(document.getElementById('editMovValor'));
  autoMoney(document.getElementById('editProdValor'));
}

function installClearAll(){
  $('#clearAll').addEventListener('click', ()=>{
    if(!confirm('Tem certeza que deseja apagar TODOS os dados?')) return;
    state.products=[]; state.movements=[];
    persistAll();
    populateProductSelect();
    renderProductsTable();
    renderMovementsDashboard();
    renderMovementsTable('movTable2');
    computeKPIs();
  });
}

function installDateFilters(){
  const btn = document.getElementById('movDateFilterBtn');
  const clear = document.getElementById('movDateClearBtn');
  if(btn){ btn.addEventListener('click', renderMovementsDashboard); }
  if(clear){
    clear.addEventListener('click', ()=>{
      const fromEl = document.getElementById('movDateFrom');
      const toEl = document.getElementById('movDateTo');
      if(fromEl) fromEl.value='';
      if(toEl) toEl.value='';
      renderMovementsDashboard();
    });
  }
}

function openModal(id){
  document.getElementById('modalBackdrop').hidden = false;
  document.getElementById(id).hidden = false;
}
function closeModal(id){
  document.getElementById('modalBackdrop').hidden = true;
  document.getElementById(id).hidden = true;
}

function installModals(){
  // product edit modal
  document.getElementById('closeProductModal')?.addEventListener('click', ()=> closeModal('productModal'));
  document.getElementById('cancelProductModal')?.addEventListener('click', ()=> closeModal('productModal'));
  // product create modal
  document.getElementById('newProductBtn')?.addEventListener('click', ()=>{
    document.getElementById('productCreateForm').reset();
    openModal('productCreateModal');
    setTimeout(()=>{
      document.getElementById('newProdId')?.focus();
    },0);
  });
  document.getElementById('closeProductCreateModal')?.addEventListener('click', ()=> closeModal('productCreateModal'));
  document.getElementById('cancelProductCreateModal')?.addEventListener('click', ()=> closeModal('productCreateModal'));

  document.getElementById('modalBackdrop')?.addEventListener('click', ()=>{
    if(!document.getElementById('productModal').hidden){ closeModal('productModal'); }
    if(!document.getElementById('movementModal').hidden){ closeModal('movementModal'); }
    if(!document.getElementById('productCreateModal').hidden){ closeModal('productCreateModal'); }
  });

  document.getElementById('productEditForm')?.addEventListener('submit', (e)=>{
    e.preventDefault();
    const idx = Number(document.getElementById('editProductIndex').value||'-1');
    if(idx<0 || !state.products[idx]) return closeModal('productModal');
    const id = document.getElementById('editProdId').value.replace(/\D+/g,'').trim();
    const name = document.getElementById('editProdName').value.trim();
    const classe = document.getElementById('editProdClasse').value.trim();
    const qtd = Number((document.getElementById('editProdQtd').value||'').replace(/\D+/g,''));
    const valor = parseMoney(document.getElementById('editProdValor').value);
    if(!id || !name) return alert('Preencha ID e Nome.');
    if(!Number.isInteger(qtd) || qtd<1) return alert('Quantidade deve ser inteiro >= 1.');
    if(Number.isNaN(valor) || valor<=0) return alert('Valor de entrada deve ser > 0.');
    const existsIdx = state.products.findIndex(p=>p.id===id && state.products.indexOf(p)!==idx);
    if(existsIdx!==-1) return alert('Já existe um produto com este código.');
    state.products[idx] = { ...state.products[idx], id, name, classe, quantidade: qtd, value: valor };
    persistAll(); populateProductSelect(); renderProductsTable(); renderMovementsDashboard(); computeKPIs(); populateProductNameDatalist();
    closeModal('productModal');
  });

  document.getElementById('productCreateForm')?.addEventListener('submit', (e)=>{
    e.preventDefault();
    const id = document.getElementById('newProdId').value.replace(/\D+/g,'').trim();
    const name = document.getElementById('newProdName').value.trim();
    const classe = document.getElementById('newProdClasse').value.trim();
    const quantidade = Number(String(document.getElementById('newProdQtd').value||'').replace(/\D/g,''));
    const value = parseMoney(document.getElementById('newProdValor').value);
    if(!/^\d+$/.test(id)) return alert('Código de barras: use apenas números.');
    if(!name) return alert('Informe o nome.');
    if(!Number.isInteger(quantidade) || quantidade<1) return alert('Quantidade deve ser inteiro >= 1.');
    if(!(value>0)) return alert('Valor inválido.');
    if(state.products.find(p=>p.id===id)) return alert('Já existe um produto com este código.');
    state.products.push({ id, name, classe, quantidade, value, createdAt: Date.now() });
    persistAll();
    populateProductSelect();
    populateProductNameDatalist();
    renderProductsTable();
    renderMovementsDashboard();
    computeKPIs();
    closeModal('productCreateModal');
  });

  // movement modal remains the same ...
  document.getElementById('closeMovementModal')?.addEventListener('click', ()=> closeModal('movementModal'));
  document.getElementById('cancelMovementModal')?.addEventListener('click', ()=> closeModal('movementModal'));
  document.getElementById('movementEditForm')?.addEventListener('submit', (e)=>{
    e.preventDefault();
    const idx = Number(document.getElementById('editMovementIndex').value||'-1');
    if(idx<0 || !state.movements[idx]) return closeModal('movementModal');
    const productId = document.getElementById('editMovProd').value;
    const p = state.products.find(x=>x.id===productId);
    if(!p) return alert('Selecione um produto.');
    const quantity = Number(document.getElementById('editMovQtd').value);
    const value = parseMoney(document.getElementById('editMovValor').value);
    const obs = document.getElementById('editMovDest').value;
    if(!Number.isInteger(quantity) || quantity<1) return alert('Quantidade inválida.');
    if(!(value>0)) return alert('Valor inválido.');
    const currentStock = computeStock(productId);
    const old = state.movements[idx];
    const delta = quantity - old.quantity;
    if(delta>0 && currentStock < delta){
      return alert(`Quantidade solicitada maior que estoque disponível. Disponível: ${currentStock}.`);
    }
    state.movements[idx] = { ...old, productId, productName:p.name, classe:p.classe, quantity, value, obs };
    persistAll(); renderMovementsDashboard(); renderMovementsTable('movTable2'); renderProductsTable(); computeKPIs();
    closeModal('movementModal');
  });
}

// Init
window.addEventListener('DOMContentLoaded', async ()=>{
  load();
  applyTheme();
  installTabs();
  installThemeToggle();
  installSorting();
  installSearch();
  installCSV();
  installClearAll();
  installInputGuards();
  installDateFilters();
  installModals();

  // Forms
  $('#productForm').addEventListener('submit', onSubmitProduct);
  $('#resetProductBtn').addEventListener('click', resetProductForm);

  $('#movForm').addEventListener('submit', onSubmitMovement);
  $('#movTable').addEventListener('click', onClickMovementsTable);
  $('#movTable2').addEventListener('click', onClickMovementsTable);
  $('#prodTable').addEventListener('click', onClickProducts);

  // tenta carregar do remoto; se ok, atualiza estado e cache local
  const remote = await remoteGetAll();
  if(remote){
    const hadRemote = (remote.products.length + remote.movements.length) > 0;
    if(hadRemote){
      state.products = remote.products;
      state.movements = remote.movements;
      save();
    } else {
      // Se remoto vazio mas local tem dados, inicializa remoto
      if(state.products.length || state.movements.length){
        remotePost('products', state.products);
        remotePost('movements', state.movements);
      }
    }
  }

  populateProductSelect();
  renderProductsTable();
  renderMovementsDashboard();
  renderMovementsTable('movTable2');
  computeKPIs();

  $('#periodSelect')?.addEventListener('change', computeKPIs);
  populateProductNameDatalist();
});

function onClickProductsDelete(e){
  const btn = e.target.closest('button[data-del-prod]');
  if(!btn) return;
  const id = btn.getAttribute('data-del-prod');
  const stock = computeStock(id);
  if(stock!==0){
    return alert('Só é possível remover quando o estoque está esgotado.');
  }
  if(!confirm('Remover produto do estoque? Esta ação também removerá os movimentos deste produto.')) return;
  const idx = state.products.findIndex(p=>p.id===id);
  if(idx!==-1){
    state.products.splice(idx,1);
    state.movements = state.movements.filter(m=> m.productId !== id);
    persistAll();
    populateProductSelect();
    populateProductNameDatalist();
    renderProductsTable();
    renderMovementsDashboard();
    renderMovementsTable('movTable2');
    computeKPIs();
  }
}


