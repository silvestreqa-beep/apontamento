// Gerador mínimo de .xlsx: ZIP sem compressão (método 0) + XML escrito à mão. Sem bibliotecas.
// abas = [{nome, cabecalho:[...], linhas:[[...]], colunasData:[índices]}] -> Uint8Array
function gerarXlsx(abas) {
  const enc = new TextEncoder();
  // remove caracteres de controle proibidos em XML 1.0 e escapa os especiais
  const esc = s => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
  const letra = i => { let s = ""; for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s; return s; };
  const serial = iso => { const [y, m, d] = iso.split("-").map(Number); return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 864e5); };
  const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

  // estilo (índice em cellXfs): 0 padrão, 1 data, 2 cabeçalho, 3 moeda, 4 pct, 5 num1, 6-9 totais (texto, moeda, pct, num1)
  const celula = (v, c, r, estilo) => {
    const ref = letra(c) + r, s = estilo ? ` s="${estilo}"` : "";
    if (v == null || v === "") return estilo > 1 ? `<c r="${ref}"${s}/>` : ""; // célula vazia com borda/fundo
    if (estilo === 1) return /^\d{4}-\d{2}-\d{2}$/.test(v) ? `<c r="${ref}" s="1"><v>${serial(v)}</v></c>` : celula(v, c, r, 0);
    if (typeof v === "number") return `<c r="${ref}"${s}><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  };
  // opcionais por aba: larguras [n], formatos {coluna: "moeda"|"pct"|"num1"|"data"}, totais [células] (última linha em negrito)
  const FMT = { moeda: 3, pct: 4, num1: 5 };
  const planilha = a => {
    const datas = new Set(a.colunasData || []), fm = a.formatos || {};
    const corpoCol = c => (datas.has(c) || fm[c] === "data" ? 1 : FMT[fm[c]] || 0);
    const lin = (cels, r) => `<row r="${r}">${cels.join("")}</row>`;
    const corpo = [lin(a.cabecalho.map((v, c) => celula(v, c, 1, 2)), 1),
      ...a.linhas.map((l, i) => lin(l.map((v, c) => celula(v, c, i + 2, corpoCol(c))), i + 2))];
    if (a.totais) { const r = a.linhas.length + 2; corpo.push(lin(a.totais.map((v, c) => celula(v, c, r, FMT[fm[c]] ? FMT[fm[c]] + 4 : 6)), r)); }
    const cols = a.larguras ? `<cols>${a.larguras.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Number(w) || 10}" customWidth="1"/>`).join("")}</cols>` : "";
    return `${XML}<worksheet ${NS}><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${corpo.join("")}</sheetData></worksheet>`;
  };

  const arquivos = [
    ["[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${abas.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
    ["_rels/.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `${XML}<workbook ${NS} xmlns:r="${REL}"><sheets>${abas.map((a, i) => `<sheet name="${esc(a.nome.replace(/[\[\]:*?\/\\]/g, " ").slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${abas.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${abas.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ["xl/styles.xml", `${XML}<styleSheet ${NS}><numFmts count="3"><numFmt numFmtId="164" formatCode="&quot;R$&quot; #,##0.00"/><numFmt numFmtId="165" formatCode="0.0%"/><numFmt numFmtId="166" formatCode="0.0"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF123F73"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FFBFBFBF"/></left><right style="thin"><color rgb="FFBFBFBF"/></right><top style="thin"><color rgb="FFBFBFBF"/></top><bottom style="thin"><color rgb="FFBFBFBF"/></bottom><diagonal/></border><border><left/><right/><top style="medium"><color rgb="FF000000"/></top><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="166" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/><xf numFmtId="0" fontId="1" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"/><xf numFmtId="164" fontId="1" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf numFmtId="165" fontId="1" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/><xf numFmtId="166" fontId="1" fillId="0" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
    ...abas.map((a, i) => [`xl/worksheets/sheet${i + 1}.xml`, planilha(a)]),
  ];

  const tabela = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc32 = b => { let c = -1; for (const x of b) c = tabela[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  // grava [offset, valor, bytes] em little-endian
  const reg = (tam, campos) => { const v = new DataView(new ArrayBuffer(tam)); campos.forEach(([o, x, t]) => t === 4 ? v.setUint32(o, x, true) : v.setUint16(o, x, true)); return new Uint8Array(v.buffer); };

  const locais = [], centrais = [];
  let pos = 0;
  arquivos.forEach(([nome, txt]) => {
    const n = enc.encode(nome), d = enc.encode(txt), crc = crc32(d);
    // nomes internos são ASCII: sem flag de UTF-8. Hora/data DOS fixas (1980-01-01).
    locais.push(reg(30, [[0, 0x04034b50, 4], [4, 20], [12, 0x21], [14, crc, 4], [18, d.length, 4], [22, d.length, 4], [26, n.length]]), n, d);
    centrais.push(reg(46, [[0, 0x02014b50, 4], [4, 20], [6, 20], [14, 0x21], [16, crc, 4], [20, d.length, 4], [24, d.length, 4], [28, n.length], [42, pos, 4]]), n);
    pos += 30 + n.length + d.length;
  });
  const tamCentral = centrais.reduce((s, x) => s + x.length, 0);
  const fim = reg(22, [[0, 0x06054b50, 4], [8, arquivos.length], [10, arquivos.length], [12, tamCentral, 4], [16, pos, 4]]);
  const saida = new Uint8Array(pos + tamCentral + 22);
  let o = 0;
  [...locais, ...centrais, fim].forEach(p => { saida.set(p, o); o += p.length; });
  return saida;
}

if (typeof module !== "undefined") module.exports = { gerarXlsx };
