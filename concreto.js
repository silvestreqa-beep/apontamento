// Módulo Concreto: cálculo do mês, gráfico (SVG) e imagem PNG — mesmo visual do módulo "Concreto Diário" original.
const fmtM3 = (v, casas) => Number(v).toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });

// regs: [{ID, DATA "yyyy-mm-dd", VOLUME, FORNECEDOR, OBSERVAÇÕES}]; mes: "yyyy-mm"
function resumoConcreto(regs, mes) {
  const registros = regs.filter(r => String(r.DATA).startsWith(mes + "-")).sort((a, b) => b.DATA < a.DATA ? -1 : b.DATA > a.DATA ? 1 : 0);
  const porDia = {};
  registros.forEach(r => { porDia[r.DATA] = (porDia[r.DATA] || 0) + Number(r.VOLUME); });
  let acumulado = 0;
  const dias = Object.keys(porDia).sort().filter(d => porDia[d] > 0).map(d => {
    acumulado += porDia[d];
    return { data: d, dia: d.slice(8, 10) + "/" + d.slice(5, 7), volume: porDia[d], acumulado };
  });
  const total = registros.reduce((s, r) => s + Number(r.VOLUME), 0);
  const nDias = Object.keys(porDia).length;
  return { mes, registros, dias, total, media: nDias ? total / nDias : 0 };
}

// Backup do módulo original (lista) ou do sistema de contratos ({dailyConcrete: [...]}) -> lançamentos para o servidor.
// Sem id (backups antigos): id fixo por data+volume+ordem, para que importar o mesmo arquivo de novo não duplique.
function lerBackupConcreto(j) {
  const lista = Array.isArray(j) ? j : j && Array.isArray(j.dailyConcrete) ? j.dailyConcrete : null;
  if (!lista) throw new Error("O JSON selecionado não contém registros de Concreto Diário válidos.");
  const vistos = {};
  return lista.map(r => {
    let d = String((r && r.date) || "");
    const b = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(d);
    d = b ? b[3] + "-" + b[2].padStart(2, "0") + "-" + b[1].padStart(2, "0") : d.slice(0, 10);
    const v = Number(r && r.volume);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !(v > 0)) return null;
    const chave = d + "_" + v;
    vistos[chave] = (vistos[chave] || 0) + 1;
    const id = r.id && /^[A-Za-z0-9_.-]{1,80}$/.test(String(r.id)) ? String(r.id) : "imp_" + chave.replace(/[^0-9_]/g, "") + "_" + vistos[chave];
    return { ID: id, DATA: d, VOLUME: v, FORNECEDOR: String(r.supplier || ""), OBSERVAÇÕES: String(r.notes || "") };
  }).filter(Boolean);
}

// Passo "redondo" do eixo Y com ~4 divisões (ex.: máximo 20,5 -> 0, 6, 12, 18, 24).
function escalaY(max) {
  const bruto = Math.max(max, 1) / 4, p = Math.pow(10, Math.floor(Math.log10(bruto)));
  const passo = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(x => x * p).find(x => x >= bruto - 1e-9);
  return { passo, topo: passo * Math.ceil(max / passo - 1e-9) || passo * 4 };
}

// Curva "monotone" (como a do gráfico original): passa por todos os pontos sem criar picos falsos.
function caminhoSuave(pts) {
  const n = pts.length;
  if (n === 1) return "";
  if (n === 2) return `M${pts[0][0]},${pts[0][1]}L${pts[1][0]},${pts[1][1]}`;
  const s = pts.slice(1).map((p, i) => (p[1] - pts[i][1]) / (p[0] - pts[i][0]));
  const t = pts.map((p, i) => {
    if (i === 0 || i === n - 1) return null;
    const h0 = p[0] - pts[i - 1][0], h1 = pts[i + 1][0] - p[0], s0 = s[i - 1], s1 = s[i], q = (s0 * h1 + s1 * h0) / (h0 + h1);
    return (Math.sign(s0) + Math.sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), 0.5 * Math.abs(q)) || 0;
  });
  t[0] = (3 * s[0] - t[1]) / 2; t[n - 1] = (3 * s[n - 2] - t[n - 2]) / 2;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const dx = (pts[i + 1][0] - pts[i][0]) / 3;
    d += `C${pts[i][0] + dx},${pts[i][1] + dx * t[i]},${pts[i + 1][0] - dx},${pts[i + 1][1] - dx * t[i + 1]},${pts[i + 1][0]},${pts[i + 1][1]}`;
  }
  return d;
}

function graficoConcreto(dias, W) {
  const H = 400, m = { t: 40, r: 30, b: 40, l: 40 }, NS = "http://www.w3.org/2000/svg";
  const el = (tag, at, texto) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); if (texto != null) e.textContent = texto; return e; };
  const { passo, topo } = escalaY(Math.max(...dias.map(d => d.volume)));
  const x = i => dias.length === 1 ? (m.l + W - m.r) / 2 : m.l + i * (W - m.l - m.r) / (dias.length - 1);
  const y = v => m.t + (1 - v / topo) * (H - m.t - m.b);
  const svg = el("svg", { xmlns: NS, viewBox: `0 0 ${W} ${H}`, width: W, height: H, "font-family": "system-ui, sans-serif", role: "img", "aria-label": "Volume de concreto por dia" });
  for (let v = 0; v <= topo + 1e-9; v += passo) {
    svg.append(el("line", { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: "#374151", "stroke-dasharray": "3 3", opacity: v ? 0.5 : 1 }),
      el("text", { x: m.l - 8, y: y(v) + 4, "text-anchor": "end", fill: "#9ca3af", "font-size": 12 }, String(+v.toFixed(2)).replace(".", ",")));
  }
  dias.forEach((d, i) => svg.append(
    el("line", { x1: x(i), x2: x(i), y1: m.t, y2: H - m.b, stroke: "#374151", "stroke-dasharray": "3 3", opacity: 0.5 }),
    el("text", { x: x(i), y: H - m.b + 22, "text-anchor": "middle", fill: "#9ca3af", "font-size": 12 }, d.dia)));
  svg.append(el("line", { x1: m.l, x2: W - m.r, y1: H - m.b, y2: H - m.b, stroke: "#4b5563" }));
  const pts = dias.map((d, i) => [x(i), y(d.volume)]);
  svg.append(el("path", { d: caminhoSuave(pts), fill: "none", stroke: "#0ea5e9", "stroke-width": 3 }));
  dias.forEach((d, i) => {
    const g = el("g", {});
    g.append(el("title", {}, `${d.dia}: ${fmtM3(d.volume, 1)} m³`),
      el("circle", { cx: pts[i][0], cy: pts[i][1], r: 6, fill: "#0ea5e9", stroke: "#1e2530", "stroke-width": 2 }),
      el("text", { x: pts[i][0], y: pts[i][1] - 15, "text-anchor": "middle", fill: "#e5e7eb", "font-size": 12, "font-weight": 600 }, `${fmtM3(d.volume, 1)} m³`));
    svg.append(g);
  });
  return svg;
}

// Imagem do painel escuro (tabela + gráfico), desenhada direto no canvas: sem biblioteca externa.
async function pngConcreto(k) {
  const P = 32, rot = 150, cel = 86, linha = 52, n = k.dias.length;
  const W = Math.max(1100, P * 2 + rot + n * cel), larg = W - 2 * P, cw = n ? (larg - rot) / n : 0;
  const yTab = 80, yGraf = yTab + 3 * linha + 60, Hg = 400, H = yGraf + 50 + (n ? Hg : 60) + P;
  const c = Object.assign(document.createElement("canvas"), { width: W * 2, height: H * 2 }), g = c.getContext("2d");
  g.scale(2, 2);
  g.fillStyle = "#f9fafb"; g.fillRect(0, 0, W, H);
  g.fillStyle = "#1e2530"; g.beginPath(); g.roundRect ? g.roundRect(0, 0, W, H, 16) : g.rect(0, 0, W, H); g.fill();
  const txt = (t, x, y, cor, fonte, al) => { g.fillStyle = cor; g.font = fonte + " system-ui, sans-serif"; g.textAlign = al || "left"; g.fillText(t, x, y); };
  txt("Resumo Mensal - Volume de Concreto Diário", P, 56, "#fff", "bold 22px");
  const linhas = [["DATA", ...k.dias.map(d => d.dia)], ["Vol/Dia m³", ...k.dias.map(d => fmtM3(d.volume, 1))], ["ACUM. m³", ...k.dias.map(d => fmtM3(d.acumulado, 1))]];
  linhas.forEach((l, r) => l.forEach((t, i) => {
    const x = i ? P + rot + (i - 1) * cw : P, w = i ? cw : rot, y = yTab + r * linha;
    g.fillStyle = r === 0 || i === 0 ? "#2a3441" : "#1e2530"; g.fillRect(x, y, w, linha);
    g.strokeStyle = "#374151"; g.strokeRect(x + 0.5, y + 0.5, w, linha);
    txt(t, i ? x + w / 2 : x + 14, y + linha / 2 + 6, r === 0 || i === 0 ? "#fff" : "#d1d5db", (r === 0 || i === 0 ? "bold " : "") + "16px", i ? "center" : "left");
  }));
  txt("Visualização Volume/Dia", P, yGraf + 30, "#fff", "bold 22px");
  const media = fmtM3(k.media, 1) + " m³ médio";
  g.font = "bold 20px system-ui, sans-serif";
  const mw = g.measureText(media).width + 32;
  g.strokeStyle = "#0ea5e9"; g.strokeRect(W - P - mw, yGraf, mw, 44);
  txt(media, W - P - mw / 2, yGraf + 29, "#0ea5e9", "bold 20px", "center");
  if (n) {
    const svg = new XMLSerializer().serializeToString(graficoConcreto(k.dias, larg));
    const img = new Image();
    await new Promise((ok, erro) => { img.onload = ok; img.onerror = erro; img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); });
    g.drawImage(img, P, yGraf + 50, larg, Hg);
  } else txt("Sem concreto lançado neste mês.", W / 2, yGraf + 90, "#9ca3af", "16px", "center");
  return c.toDataURL("image/png");
}

if (typeof module !== "undefined") module.exports = { resumoConcreto, lerBackupConcreto, escalaY, caminhoSuave, fmtM3 };
