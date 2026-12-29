// api/mcp.js — Conector da Neuroplasticidar para o Claude (MCP, HTTP)
//
// A Jaque escreve o artigo no Claude dela e pede "salva como rascunho no site".
// O Claude chama as ferramentas abaixo. Fluxo:
//   1. salvar_rascunho  → grava na tabela `artigos` (status rascunho) e devolve
//                         um link de pré-visualização.
//   2. publicar_artigo  → só depois que ela aprovar a prévia. Gera a página,
//                         põe o card em Conteúdos e o link no mapa do site.
//
// Endereço para colar no Claude:  https://neuroplasticidar.gruposja.com/mcp/<MCP_ARTIGOS_KEY>
// Variáveis na Vercel: MCP_ARTIGOS_KEY (+ as que o publicar-artigo já usa).

import crypto from 'node:crypto';
import { sb, renderArtigo, pegarCss, publicarNoSite, SITE } from './publicar-artigo.js';

const OBJETIVOS = ['linguagem', 'comunicacao', 'vocabulario', 'motora-fina', 'motora-grossa', 'sensorial',
  'avd', 'emocoes', 'pre-alfa', 'alfa', 'reforcadores', 'simbolico', 'funcoes', 'telas', 'sono'];

const blocoSchema = {
  type: 'array',
  items: { type: 'object', properties: { titulo: { type: 'string' }, texto: { type: 'string' } }, required: ['titulo', 'texto'] }
};

const TOOLS = [
  {
    name: 'guia_de_artigo',
    description: 'Mostra como os artigos da Neuroplasticidar são montados (seções, tom, regras). Leia antes do primeiro rascunho da conversa.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'listar_artigos',
    description: 'Lista os artigos do site da Neuroplasticidar (rascunhos e publicados), com slug, título e status.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'salvar_rascunho',
    description: 'Salva (ou atualiza, se o slug já existir) um artigo como RASCUNHO no site da Neuroplasticidar e devolve o link de pré-visualização. Não publica nada. Depois de salvar, mostre o link da prévia para a pessoa conferir.',
    inputSchema: {
      type: 'object',
      properties: {
        titulo: { type: 'string', description: 'Título grande da página (H1).' },
        descricao: { type: 'string', description: 'Resumo de 1 a 2 frases (até ~160 caracteres). Vira subtítulo e descrição no Google.' },
        texto: { type: 'string', description: 'Corpo principal. Parágrafos separados por linha em branco. Aceita "## Título de seção", "### Subtítulo", listas com "- item", **negrito** e [link](url).' },
        slug: { type: 'string', description: 'Opcional. Endereço da página, ex.: crianca-que-morde. Se faltar, é criado a partir do título.' },
        categoria: { type: 'string', description: 'Etiqueta curta mostrada no topo e no card, ex.: "Comportamento", "Linguagem", "Rotina".' },
        titulo_google: { type: 'string', description: 'Opcional. Título para o Google (até ~60 caracteres). Se faltar, usa o título.' },
        palavras_chave: { type: 'string', description: 'Opcional. Palavras-chave separadas por vírgula.' },
        autor: { type: 'string', description: 'Opcional. Padrão: Equipe Neuroplasticidar.' },
        tempo_leitura: { type: 'string', description: 'Opcional, ex.: "5 min de leitura".' },
        por_tras: { ...blocoSchema, description: 'Opcional. Seção "O que costuma estar por trás": blocos {titulo, texto}.' },
        quando_procurar: { type: 'array', items: { type: 'string' }, description: 'Opcional. Seção "Quando procurar avaliação": itens curtos.' },
        quando_nota: { type: 'string', description: 'Opcional. Quadro "Vale saber" depois da lista acima.' },
        profissionais: { ...blocoSchema, description: 'Opcional. Seção "Qual profissional avalia isso": {titulo: profissão, texto}.' },
        em_casa: { ...blocoSchema, description: 'Opcional. Seção "O que dá para fazer em casa esta semana": {titulo, texto}.' },
        objetivos: { type: 'array', items: { type: 'string', enum: OBJETIVOS }, description: 'Opcional. Objetivos do acervo ligados ao tema; viram links para os materiais.' },
        faq: { type: 'array', items: { type: 'object', properties: { pergunta: { type: 'string' }, resposta: { type: 'string' } }, required: ['pergunta', 'resposta'] }, description: 'Opcional. Perguntas frequentes.' }
      },
      required: ['titulo', 'descricao', 'texto', 'categoria']
    }
  },
  {
    name: 'publicar_artigo',
    description: 'Publica no site um rascunho já salvo. Use SOMENTE depois que a pessoa viu a prévia e disse claramente que pode publicar. A página entra no ar em cerca de 1 minuto.',
    inputSchema: { type: 'object', properties: { slug: { type: 'string' } }, required: ['slug'] }
  }
];

const GUIA = `Artigos da Neuroplasticidar (seção Conteúdos do site)

Público: mães, pais e cuidadores, e também profissionais (fono, TO, psicopedagogia). Tom acolhedor, simples e prático, sem jargão e sem prometer cura ou resultado.
Regras:
- Nunca diagnosticar nem dizer que o texto substitui avaliação. A página já mostra um aviso de que é informativa.
- Falar de desafios do dia a dia (fala, atenção, emoções, rotina, aprendizagem), para todo tipo de criança, inclusive neurodivergentes, sem reduzir a TEA/TDAH.
- Frases curtas, parágrafos de 2 a 4 linhas, uma ideia por parágrafo.

Estrutura (só "texto" é obrigatório; as seções opcionais aparecem com títulos fixos):
1. texto — abertura e corpo livre (pode ter "## seções" próprias).
2. por_tras — "O que costuma estar por trás".
3. quando_procurar + quando_nota — "Quando procurar avaliação".
4. profissionais — "Qual profissional avalia isso".
5. em_casa — "O que dá para fazer em casa esta semana".
6. objetivos — links para os materiais do acervo: ${OBJETIVOS.join(', ')}.
7. faq — perguntas frequentes (ótimo para o Google).

Fluxo: salvar_rascunho → mostrar o link da prévia → só publicar_artigo depois do "pode publicar".`;

// ── utilidades ─────────────────────────────────────────────
const limpa = v => String(v == null ? '' : v)
  .replace(/<\s*\/?\s*(script|iframe|object|embed|style)[^>]*>/gi, '')
  .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  .replace(/javascript:/gi, '');
const limpaBlocos = a => (Array.isArray(a) ? a : []).map(b => ({ titulo: limpa(b.titulo), texto: limpa(b.texto) }));
const slugify = t => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);
const tokenPrevia = id => crypto.createHmac('sha256', process.env.MCP_ARTIGOS_KEY).update(String(id)).digest('hex').slice(0, 24);
const linkPrevia = id => `${SITE}/api/mcp?previa=${id}&t=${tokenPrevia(id)}`;
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const texto = t => ({ content: [{ type: 'text', text: t }] });
const erroTool = t => ({ content: [{ type: 'text', text: t }], isError: true });

async function chamar(nome, args) {
  if (nome === 'guia_de_artigo') return texto(GUIA);

  if (nome === 'listar_artigos') {
    const l = await sb('artigos?select=slug,h1,status,pasta,updated_at&order=updated_at.desc&limit=50');
    if (!l.length) return texto('Ainda não há artigos.');
    return texto(l.map(a => `- [${a.status}] ${a.h1} — /${a.pasta}/${a.slug}`).join('\n'));
  }

  if (nome === 'salvar_rascunho') {
    const slug = slugify(args.slug || args.titulo);
    if (!slug) return erroTool('Título ou slug inválido.');
    const reg = {
      slug, pasta: 'sinais',
      h1: limpa(args.titulo).slice(0, 160),
      title_seo: limpa(args.titulo_google || args.titulo).slice(0, 90),
      descricao: limpa(args.descricao).slice(0, 300),
      keywords: limpa(args.palavras_chave || ''),
      badge: limpa(args.categoria || 'Artigo').slice(0, 40),
      autor: limpa(args.autor || 'Equipe Neuroplasticidar'),
      tempo_leitura: limpa(args.tempo_leitura || `${Math.max(2, Math.round(String(args.texto).split(/\s+/).length / 200))} min de leitura`),
      lead: limpa(args.texto),
      por_tras: limpaBlocos(args.por_tras),
      quando: (args.quando_procurar || []).map(limpa),
      quando_nota: limpa(args.quando_nota || ''),
      profissionais: limpaBlocos(args.profissionais),
      em_casa: limpaBlocos(args.em_casa),
      objetivos: (args.objetivos || []).filter(o => OBJETIVOS.includes(o)),
      faq: (args.faq || []).map(f => ({ pergunta: limpa(f.pergunta), resposta: limpa(f.resposta) }))
    };
    const [existe] = await sb(`artigos?slug=eq.${slug}&select=id,status`);
    let a;
    if (existe) [a] = await sb(`artigos?id=eq.${existe.id}`, { method: 'PATCH', body: JSON.stringify(reg) });
    else [a] = await sb('artigos', { method: 'POST', body: JSON.stringify({ ...reg, status: 'rascunho' }) });
    const jaNoAr = existe && existe.status === 'publicado';
    return texto(`Rascunho ${existe ? 'atualizado' : 'salvo'}: "${a.h1}".\nPrévia: ${linkPrevia(a.id)}\n` +
      (jaNoAr ? 'Atenção: esse artigo já está publicado. A versão no ar só muda quando você publicar de novo.'
              : 'Ainda não está no ar. Quando aprovar a prévia, peça para publicar.'));
  }

  if (nome === 'publicar_artigo') {
    const [a] = await sb(`artigos?slug=eq.${slugify(args.slug)}&select=*`);
    if (!a) return erroTool('Não encontrei esse artigo. Use listar_artigos para ver os slugs.');
    const irmas = await sb(`artigos?status=eq.publicado&pasta=eq.${a.pasta}&id=neq.${a.id}&select=slug,h1,descricao,badge,pasta&order=publicado_em.desc&limit=3`);
    const r = await publicarNoSite(a, irmas, 'Claude da Jaque');
    return texto(`Publicado! Em cerca de 1 minuto estará em ${r.url}\nO card já entra em Conteúdos (${SITE}/sinais/) e o link vai para o mapa do site do Google.`);
  }
  return erroTool('Ferramenta desconhecida: ' + nome);
}

export default async function handler(req, res) {
  const chave = process.env.MCP_ARTIGOS_KEY;

  // Prévia de rascunho (link assinado, não precisa da chave do conector)
  if (req.method === 'GET' && req.query.previa) {
    const id = String(req.query.previa);
    if (!chave || req.query.t !== tokenPrevia(id)) return res.status(403).send('Link de prévia inválido.');
    const [a] = await sb(`artigos?id=eq.${encodeURIComponent(id)}&select=*`);
    if (!a) return res.status(404).send('Rascunho não encontrado.');
    const html = renderArtigo(a, [], await pegarCss())
      .replace('<head>', '<head><meta name="robots" content="noindex">')
      .replace('<body>', '<body><div style="background:#C9962A;color:#231803;text-align:center;padding:10px;font:600 14px DM Sans,sans-serif">PRÉVIA — este artigo ainda não está publicado</div>');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(200).send(html);
  }

  if (!chave || req.query.k !== chave) return res.status(401).json({ error: 'unauthorized' });
  if (req.method === 'GET') return res.status(405).setHeader('Allow', 'POST').end();
  if (req.method !== 'POST') return res.status(405).end();

  const msg = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  const lote = Array.isArray(msg) ? msg : [msg];
  const respostas = [];
  for (const m of lote) {
    if (!m || m.id === undefined || m.id === null) continue; // notificações
    try {
      if (m.method === 'initialize') {
        respostas.push(ok(m.id, {
          protocolVersion: (m.params && m.params.protocolVersion) || '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'neuroplasticidar-artigos', version: '1.0.0' },
          instructions: 'Conector do site da Neuroplasticidar. Salve artigos como rascunho, mostre a prévia e só publique depois da aprovação.'
        }));
      } else if (m.method === 'ping') respostas.push(ok(m.id, {}));
      else if (m.method === 'tools/list') respostas.push(ok(m.id, { tools: TOOLS }));
      else if (m.method === 'tools/call') {
        let r;
        try { r = await chamar(m.params.name, m.params.arguments || {}); }
        catch (e) { console.error(e); r = erroTool('Erro: ' + String(e.message || e).slice(0, 300)); }
        respostas.push(ok(m.id, r));
      } else respostas.push({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } });
    } catch (e) {
      respostas.push({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: String(e.message || e) } });
    }
  }
  if (!respostas.length) return res.status(202).end();
  res.setHeader('Content-Type', 'application/json');
  return res.status(200).send(JSON.stringify(Array.isArray(msg) ? respostas : respostas[0]));
}
