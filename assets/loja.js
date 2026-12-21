/* ═══════════════════════════════════════════════════════════════
   LOJA — brinquedos vendidos pela loja Wix da Neuroplasticidar
   ───────────────────────────────────────────────────────────────
   O site mostra os produtos com o visual da Neuro, monta o
   carrinho aqui, e só o pagamento acontece na página do Wix —
   é o pedido no Wix que avisa o fornecedor para entregar.

   Fala com a API REST do Wix direto pelo fetch, sem SDK.
   Client ID do "Site Neuroplasticidar" (Wix > Configurações >
   Headless). Não é segredo: é feito para ficar no navegador.
   ═══════════════════════════════════════════════════════════════ */
(function(){
'use strict';

const CLIENT_ID='1ea5812b-e869-476c-8d05-902928501d11';
const WIX='https://www.wixapis.com';
const APP_LOJA='215238eb-22a5-4c36-9e7b-e7c08025e04e';   /* Wix Stores, fixo */

/* Mostrar o preço "de" riscado? Só ligue se esse preço cheio já foi
   praticado de verdade — riscar um preço que nunca existiu pode ser
   lido como propaganda enganosa (CDC). */
const MOSTRAR_RISCADO=false;

const CAMPOS=['CURRENCY','PLAIN_DESCRIPTION','MEDIA_ITEMS_INFO','DISCOUNT_INFO'];

/* ── utilidades ── */
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const brl=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const ls={
  get(k){try{return JSON.parse(localStorage.getItem(k)||'null')}catch(e){return null}},
  set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}},
  del(k){try{localStorage.removeItem(k)}catch(e){}}
};

/* Imagem do Wix no tamanho certo (as originais vêm grandes) */
function img(url,w){
  if(url&&typeof url==='object')url=url.url||url.id||'';   /* o carrinho manda {id,url,…} */
  if(!url)return '';
  let id='';
  const m1=String(url).match(/static\.wixstatic\.com\/media\/([^/?#]+)/);
  const m2=String(url).match(/^wix:image:\/\/v1\/([^/#]+)/);
  if(m1)id=m1[1]; else if(m2)id=m2[1]; else return url;
  return `https://static.wixstatic.com/media/${id}/v1/fill/w_${w},h_${w},al_c,q_85,enc_auto/${id}`;
}

/* ══ Sessão de visitante ══
   O carrinho do Wix fica preso ao visitante. Guardamos o refresh
   token para a mesma pessoa continuar com o mesmo carrinho. */
const K_TOKEN='np_loja_token';
let tokenEmAndamento=null;

async function pedeToken(corpo){
  const r=await fetch(WIX+'/oauth2/token',{method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify(corpo)});
  if(!r.ok)throw new Error('token '+r.status);
  return r.json();
}
async function token(forcar){
  const agora=Date.now()/1000;
  const t=ls.get(K_TOKEN);
  if(!forcar&&t&&t.access&&t.exp>agora+60)return t.access;
  if(tokenEmAndamento)return tokenEmAndamento;
  tokenEmAndamento=(async()=>{
    let j=null;
    if(t&&t.refresh){
      try{ j=await pedeToken({clientId:CLIENT_ID,grantType:'refresh_token',refresh_token:t.refresh}); }
      catch(e){ j=null; }
    }
    if(!j||!j.access_token) j=await pedeToken({clientId:CLIENT_ID,grantType:'anonymous'});
    const novo={access:j.access_token,refresh:j.refresh_token||(t&&t.refresh)||null,exp:agora+(j.expires_in||14400)};
    ls.set(K_TOKEN,novo);
    return novo.access;
  })();
  try{ return await tokenEmAndamento; } finally{ tokenEmAndamento=null; }
}

async function api(caminho,corpo,metodo,tentativa){
  const tk=await token(tentativa===2);
  const r=await fetch(WIX+caminho,{
    method:metodo||(corpo?'POST':'GET'),
    headers:{'Authorization':tk,'Content-Type':'application/json'},
    body:corpo?JSON.stringify(corpo):undefined
  });
  if(r.status===401&&tentativa!==2)return api(caminho,corpo,metodo,2);
  const j=await r.json().catch(()=>({}));
  if(!r.ok){const e=new Error(j.message||('Wix '+r.status));e.status=r.status;e.corpo=j;throw e;}
  return j;
}

/* ══ Catálogo ══ */
const K_CAT='np_loja_catalogo';
async function produtos(){
  try{
    const c=JSON.parse(sessionStorage.getItem(K_CAT)||'null');
    if(c&&Date.now()-c.em<5*60*1000)return c.lista;      /* 5 min de cache */
  }catch(e){}
  const j=await api('/stores/v3/products/query',{query:{cursorPaging:{limit:100}},fields:CAMPOS});
  const lista=(j.products||[]).filter(p=>p.visible!==false).map(normaliza);
  try{sessionStorage.setItem(K_CAT,JSON.stringify({em:Date.now(),lista}))}catch(e){}
  return lista;
}

function valor(m){ return m&&m.amount!=null?Number(m.amount):null; }

/* Alguns produtos chegam com HTML colado como texto na descrição
   ("<h1>…</h1><p>…</p>"). Vira texto corrido, com as quebras e os itens. */
function textoLimpo(s){
  return String(s||'')
    .replace(/<\s*br\s*\/?>/gi,'\n')
    .replace(/<\s*\/\s*(p|div|h[1-6]|li|ul|ol)\s*>/gi,'\n')
    .replace(/<\s*li[^>]*>/gi,'• ')
    .replace(/<[^>]+>/g,'')
    .replace(/&nbsp;/g,' ').replace(/&quot;/g,'"').replace(/&#39;/g,"'")
    .replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&')
    .replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').replace(/\n\n(?=• )/g,'\n')
    .trim();
}

function normaliza(p){
  const min=valor(p.actualPriceRange&&p.actualPriceRange.minValue);
  const max=valor(p.actualPriceRange&&p.actualPriceRange.maxValue);
  const de =valor(p.compareAtPriceRange&&p.compareAtPriceRange.minValue);
  const fotos=((p.media&&p.media.itemsInfo&&p.media.itemsInfo.items)||[])
    .map(i=>i.image&&i.image.url).filter(Boolean);
  const capa=(p.media&&p.media.main&&p.media.main.image&&p.media.main.image.url)||fotos[0]||'';
  return {
    id:p.id, slug:p.slug, nome:p.name||'',
    descricao:textoLimpo(p.plainDescription),
    capa, fotos:fotos.length?fotos:(capa?[capa]:[]),
    min, max, de:(de&&min&&de>min)?de:null,
    status:(p.inventory&&p.inventory.availabilityStatus)||'IN_STOCK',
    opcoes:(p.options||[]).map(o=>({
      id:o.id, nome:o.name,
      escolhas:((o.choicesSettings&&o.choicesSettings.choices)||[]).map(c=>({id:c.choiceId,nome:c.name}))
    }))
  };
}

async function produto(chave){
  const lista=await produtos();
  return lista.find(p=>p.slug===chave||p.id===chave)||null;
}

async function variantes(produtoId){
  const j=await api('/stores/v3/products/query-variants',
    {query:{filter:{'productData.productId':produtoId},cursorPaging:{limit:100}}});
  return (j.variants||[]).map(v=>({
    id:v.id,
    /* query-variants devolve optionChoices; outras rotas usam choices */
    escolhas:(v.optionChoices||v.choices||[]).map(c=>c.optionChoiceIds||{}),
    emEstoque:!(v.inventoryStatus&&v.inventoryStatus.inStock===false),
    preco:valor(v.price&&v.price.actualPrice),
    de:valor(v.price&&v.price.compareAtPrice)
  }));
}

/* Texto do preço de um produto na vitrine */
function precoHTML(p){
  if(p.min==null)return '<span class="lj-preco">Sob consulta</span>';
  const faixa=(p.max!=null&&p.max>p.min)?`a partir de ${brl(p.min)}`:brl(p.min);
  const risc=(MOSTRAR_RISCADO&&p.de)?`<s class="lj-de">${brl(p.de)}</s> `:'';
  return `${risc}<span class="lj-preco">${faixa}</span>`;
}

/* Card da vitrine — mesmo desenho dos cards de brinquedo do site */
function card(p){
  const esgot=p.status==='OUT_OF_STOCK';
  return `<a class="brq-card${esgot?' lj-esgot':''}" href="/brinquedo/?p=${encodeURIComponent(p.slug)}">
    <div class="brq-img">${p.capa?`<img src="${esc(img(p.capa,480))}" alt="${esc(p.nome)}" loading="lazy">`:'<span class="ph">🧸</span>'}
      ${esgot?'<span class="lj-selo">Esgotado</span>':''}</div>
    <div class="brq-body"><h3>${esc(p.nome)}</h3>
      <div class="brq-pe">${precoHTML(p)}</div></div>
  </a>`;
}

/* ══ Carrinho ══ */
const VAZIO={id:null,linhas:[],subtotal:0,quantidade:0};

function leCarrinho(c){
  if(!c)return {...VAZIO};
  const linhas=(c.lineItems||[]).map(l=>({
    id:l.id,
    nome:(l.productName&&(l.productName.translated||l.productName.original))||'',
    qtd:l.quantity||1,
    preco:Number((l.price&&(l.price.convertedAmount||l.price.amount))||0),
    detalhe:(l.descriptionLines||[]).map(d=>{
      const n=d.name&&(d.name.translated||d.name.original);
      const v=(d.plainText&&(d.plainText.translated||d.plainText.original))||(d.colorInfo&&(d.colorInfo.translated||d.colorInfo.original));
      return n&&v?`${n}: ${v}`:'';
    }).filter(Boolean).join(' · '),
    imagem:l.image||'',
    disponivel:!(l.availability&&l.availability.status==='NOT_AVAILABLE')
  }));
  return {
    id:c.id, linhas,
    subtotal:Number((c.subtotal&&(c.subtotal.convertedAmount||c.subtotal.amount))||linhas.reduce((s,l)=>s+l.preco*l.qtd,0)),
    quantidade:linhas.reduce((s,l)=>s+l.qtd,0)
  };
}

let estado={...VAZIO};
const ouvintes=[];
function avisa(){ ouvintes.forEach(f=>{try{f(estado)}catch(e){}}); }
function guarda(c){ estado=leCarrinho(c); avisa(); return estado; }

async function carrinho(){
  try{ const j=await api('/ecom/v1/carts/current'); return guarda(j.cart); }
  catch(e){ if(e.status===404)return guarda(null); throw e; }
}
async function adicionar(produtoId,variantId,qtd){
  const linha={quantity:qtd||1,catalogReference:{appId:APP_LOJA,catalogItemId:produtoId}};
  if(variantId)linha.catalogReference.options={variantId};
  const j=await api('/ecom/v1/carts/current/add-to-cart',{lineItems:[linha]});
  if(window.gtag)gtag('event','add_to_cart',{currency:'BRL',items:[{item_id:produtoId,quantity:qtd||1}]});
  return guarda(j.cart);
}
async function alterar(linhaId,qtd){
  if(qtd<1)return remover(linhaId);
  const j=await api('/ecom/v1/carts/current/update-line-items-quantity',{lineItems:[{id:linhaId,quantity:qtd}]});
  return guarda(j.cart);
}
async function remover(linhaId){
  const j=await api('/ecom/v1/carts/current/remove-line-items',{lineItemIds:[linhaId]});
  return guarda(j.cart);
}

/* Pagamento: cria o checkout no Wix e manda a pessoa para lá.
   Depois de pagar, o Wix devolve para /brinquedos/obrigado/. */
async function finalizar(){
  if(window.gtag)gtag('event','begin_checkout',{currency:'BRL'});
  const ck=await api('/ecom/v1/carts/current/create-checkout',{channelType:'WEB'});
  const origem=location.origin;
  const rs=await api('/redirect-session/v1/redirect-session',{
    ecomCheckout:{checkoutId:ck.checkoutId},
    callbacks:{postFlowUrl:origem+'/brinquedos/',thankYouPageUrl:origem+'/brinquedos/obrigado/'}
  });
  const url=rs.redirectSession&&rs.redirectSession.fullUrl;
  if(!url)throw new Error('sem link de pagamento');
  location.assign(url);
}

/* ══ Gaveta do carrinho (vale para qualquer página que carregue a loja) ══ */
function montaGaveta(){
  if(document.getElementById('lj-gaveta'))return;
  const wrap=document.createElement('div');
  wrap.innerHTML=`
  <button type="button" class="lj-botao" id="lj-botao" aria-label="Abrir carrinho" hidden>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 7h13l-1.4 8.2a2 2 0 0 1-2 1.8H9.4a2 2 0 0 1-2-1.7L5.6 4.6A1.5 1.5 0 0 0 4.1 3.5H3"/><circle cx="10" cy="20.5" r="1.1"/><circle cx="17" cy="20.5" r="1.1"/></svg>
    <span>Carrinho</span><b id="lj-conta">0</b>
  </button>
  <div class="lj-fundo" id="lj-fundo" hidden></div>
  <aside class="lj-gaveta" id="lj-gaveta" aria-label="Carrinho" aria-hidden="true">
    <div class="lj-topo"><h2>Seu carrinho</h2>
      <button type="button" class="lj-fechar" id="lj-fechar" aria-label="Fechar carrinho">×</button></div>
    <div class="lj-linhas" id="lj-linhas"></div>
    <div class="lj-rodape" id="lj-rodape" hidden>
      <div class="lj-sub"><span>Subtotal</span><b id="lj-sub">R$ 0,00</b></div>
      <p class="lj-nota">Frete e pagamento na próxima etapa, em ambiente seguro.</p>
      <button type="button" class="lj-pagar" id="lj-pagar">Finalizar compra</button>
      <p class="lj-erro" id="lj-erro" hidden></p>
    </div>
  </aside>`;
  document.body.appendChild(wrap);

  const $=id=>document.getElementById(id);
  $('lj-botao').onclick=abrir;
  $('lj-fechar').onclick=fechar;
  $('lj-fundo').onclick=fechar;
  document.addEventListener('keydown',e=>{if(e.key==='Escape')fechar();});
  $('lj-pagar').onclick=async()=>{
    const b=$('lj-pagar'),er=$('lj-erro');
    b.disabled=true; b.textContent='Abrindo o pagamento…'; er.hidden=true;
    try{ await finalizar(); }
    catch(e){
      b.disabled=false; b.textContent='Finalizar compra';
      er.textContent='Não deu para abrir o pagamento agora. Tente de novo em instantes.'; er.hidden=false;
    }
  };
  $('lj-linhas').addEventListener('click',async e=>{
    const b=e.target.closest('[data-acao]'); if(!b)return;
    const id=b.dataset.linha, l=estado.linhas.find(x=>x.id===id); if(!l)return;
    b.disabled=true;
    try{
      if(b.dataset.acao==='mais')await alterar(id,l.qtd+1);
      else if(b.dataset.acao==='menos')await alterar(id,l.qtd-1);
      else await remover(id);
    }catch(err){ b.disabled=false; }
  });
  ouvintes.push(desenhaGaveta);
  desenhaGaveta(estado);
}

function desenhaGaveta(c){
  const $=id=>document.getElementById(id);
  if(!$('lj-gaveta'))return;
  $('lj-conta').textContent=c.quantidade;
  $('lj-botao').hidden=c.quantidade<1;
  $('lj-rodape').hidden=!c.linhas.length;
  $('lj-sub').textContent=brl(c.subtotal);
  $('lj-linhas').innerHTML=c.linhas.length
    ? c.linhas.map(l=>`
      <div class="lj-linha${l.disponivel?'':' lj-indisp'}">
        <div class="lj-mini">${l.imagem?`<img src="${esc(img(l.imagem,140))}" alt="">`:'🧸'}</div>
        <div class="lj-info">
          <b>${esc(l.nome)}</b>
          ${l.detalhe?`<span>${esc(l.detalhe)}</span>`:''}
          ${l.disponivel?'':'<span class="lj-aviso">Indisponível no momento</span>'}
          <div class="lj-qtd">
            <button type="button" data-acao="menos" data-linha="${esc(l.id)}" aria-label="Tirar um">−</button>
            <em>${l.qtd}</em>
            <button type="button" data-acao="mais" data-linha="${esc(l.id)}" aria-label="Pôr mais um">+</button>
            <button type="button" class="lj-tirar" data-acao="tirar" data-linha="${esc(l.id)}">Remover</button>
          </div>
        </div>
        <div class="lj-valor">${brl(l.preco*l.qtd)}</div>
      </div>`).join('')
    : `<div class="lj-vazio"><p>Seu carrinho está vazio.</p><a href="/brinquedos/">Ver brinquedos</a></div>`;
}

function abrir(){
  const g=document.getElementById('lj-gaveta'); if(!g)return;
  document.getElementById('lj-fundo').hidden=false;
  g.classList.add('aberta'); g.setAttribute('aria-hidden','false');
  document.documentElement.classList.add('lj-travado');
}
function fechar(){
  const g=document.getElementById('lj-gaveta'); if(!g)return;
  document.getElementById('lj-fundo').hidden=true;
  g.classList.remove('aberta'); g.setAttribute('aria-hidden','true');
  document.documentElement.classList.remove('lj-travado');
}

function inicia(){
  montaGaveta();
  carrinho().catch(()=>{});      /* sem internet ou sem carrinho: segue vazio */
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',inicia);
else inicia();

window.Loja={produtos,produto,variantes,card,precoHTML,img,brl,esc,
  carrinho,adicionar,alterar,remover,finalizar,abrir,fechar,
  get estado(){return estado}, ouvir:f=>ouvintes.push(f), MOSTRAR_RISCADO};
})();
