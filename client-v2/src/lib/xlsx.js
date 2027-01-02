/**
 * Minimal, dependency-free .xlsx writer (one worksheet).
 *
 * An .xlsx file is a ZIP of a few XML parts. This builds those parts and zips
 * them, compressing with the browser's built-in CompressionStream when
 * available (stored/uncompressed otherwise — still a valid file).
 *
 * Usage:
 *   await downloadXlsx('Report.xlsx', [{ name: 'Sheet name', columns, rows }, ...])
 *   columns: [{ header, width?, wrap?, type?: 'string' | 'number' | 'date' | 'datetime' }]
 *   rows:    arrays of cell values; for date/datetime columns pass an Excel
 *            serial number (see toExcelSerial) or null for an empty cell.
 */

const enc = new TextEncoder();

// ── ZIP ────────────────────────────────────────────────────────────────────
const CRC_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
        let c = n;
        for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
        t[n] = c >>> 0;
    }
    return t;
})();

function crc32(buf) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
}

async function deflateRaw(data) {
    if (typeof CompressionStream === 'undefined') return null;
    try {
        const stream = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
        return new Uint8Array(await new Response(stream).arrayBuffer());
    } catch {
        return null;
    }
}

async function buildZip(files) {
    const chunks = [];
    const central = [];
    let offset = 0;

    for (const { name, data } of files) {
        const nameBytes = enc.encode(name);
        const crc = crc32(data);
        const compressed = await deflateRaw(data);
        const method = compressed ? 8 : 0;
        const body = compressed || data;

        const local = new DataView(new ArrayBuffer(30));
        local.setUint32(0, 0x04034b50, true);   // local file header
        local.setUint16(4, 20, true);           // version needed
        local.setUint16(6, 0, true);            // flags
        local.setUint16(8, method, true);
        local.setUint16(10, 0, true);           // time
        local.setUint16(12, 0x21, true);        // date: 1980-01-01
        local.setUint32(14, crc, true);
        local.setUint32(18, body.length, true);
        local.setUint32(22, data.length, true);
        local.setUint16(26, nameBytes.length, true);
        local.setUint16(28, 0, true);
        chunks.push(new Uint8Array(local.buffer), nameBytes, body);

        const cd = new DataView(new ArrayBuffer(46));
        cd.setUint32(0, 0x02014b50, true);      // central directory header
        cd.setUint16(4, 20, true);
        cd.setUint16(6, 20, true);
        cd.setUint16(8, 0, true);
        cd.setUint16(10, method, true);
        cd.setUint16(12, 0, true);
        cd.setUint16(14, 0x21, true);
        cd.setUint32(16, crc, true);
        cd.setUint32(20, body.length, true);
        cd.setUint32(24, data.length, true);
        cd.setUint16(28, nameBytes.length, true);
        cd.setUint32(42, offset, true);         // offset of local header
        central.push(new Uint8Array(cd.buffer), nameBytes);

        offset += 30 + nameBytes.length + body.length;
    }

    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);         // end of central directory
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);

    return new Blob([...chunks, ...central, new Uint8Array(end.buffer)], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
}

// ── Spreadsheet XML ──────────────────────────────────────────────────────────
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// Escape for XML and drop control characters Excel refuses to open.
const esc = (s) => String(s)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const colName = (i) => {
    let s = '';
    for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
    return s;
};

// Style indexes, matching cellXfs in STYLES below.
const STYLE = { header: 1, date: 2, datetime: 3, wrap: 4 };

const STYLES = `${XML_HEAD}<styleSheet xmlns="${NS}">
<numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy hh:mm"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF1E3166"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

function cellXml(ref, value, type, wrap) {
    if (value === null || value === undefined || value === '') return '';
    if (type === 'number' && Number.isFinite(Number(value))) {
        return `<c r="${ref}"><v>${Number(value)}</v></c>`;
    }
    if ((type === 'date' || type === 'datetime') && Number.isFinite(value)) {
        return `<c r="${ref}" s="${STYLE[type]}"><v>${value}</v></c>`;
    }
    const s = wrap ? ` s="${STYLE.wrap}"` : '';
    return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
}

function sheetXml(columns, rows) {
    const lastCol = colName(columns.length - 1);
    const lastRow = rows.length + 1;
    const cols = columns.map((c, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${c.width || 14}" customWidth="1"/>`).join('');
    const header = `<row r="1">${columns.map((c, i) =>
        `<c r="${colName(i)}1" t="inlineStr" s="${STYLE.header}"><is><t xml:space="preserve">${esc(c.header)}</t></is></c>`).join('')}</row>`;
    const body = rows.map((row, r) =>
        `<row r="${r + 2}">${columns.map((c, i) => cellXml(`${colName(i)}${r + 2}`, row[i], c.type, c.wrap)).join('')}</row>`).join('');
    return `${XML_HEAD}<worksheet xmlns="${NS}">`
        + `<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
        + `<cols>${cols}</cols><sheetData>${header}${body}</sheetData>`
        + `<autoFilter ref="A1:${lastCol}${lastRow}"/></worksheet>`;
}

// ── Public API ───────────────────────────────────────────────────────────────
const IST_OFFSET_MS = 330 * 60000;
const EXCEL_EPOCH_DAYS = 25569; // days from 1899-12-30 to 1970-01-01

/**
 * Excel date serial for a stored value, or null.
 * - 'YYYY-MM-DD' (a plain date, e.g. due dates) is taken as that calendar day.
 * - Timestamps (ISO, or SQLite "YYYY-MM-DD HH:MM:SS" which is UTC) are shown
 *   in Indian Standard Time, as everywhere else in the app.
 */
export function toExcelSerial(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'object' && value._seconds) value = value._seconds * 1000;
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return Date.parse(`${value}T00:00:00Z`) / 86400000 + EXCEL_EPOCH_DAYS;
    }
    let ms;
    if (typeof value === 'number') ms = value;
    else {
        const s = String(value);
        ms = Date.parse(/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) ? s : s.replace(' ', 'T') + 'Z');
    }
    if (!Number.isFinite(ms)) return null;
    return (ms + IST_OFFSET_MS) / 86400000 + EXCEL_EPOCH_DAYS;
}

/**
 * Build and download a workbook.
 * sheets: [{ name, columns, rows }] — one worksheet each, in order.
 */
export async function downloadXlsx(filename, sheets) {
    const names = new Set();
    const prepared = sheets.map((sheet, i) => {
        // Sheet names: max 31 chars, no \ / ? * [ ] :, unique
        let name = String(sheet.name || `Sheet${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31).trim() || `Sheet${i + 1}`;
        while (names.has(name.toLowerCase())) name = `${name.slice(0, 28)} ${i + 1}`;
        names.add(name.toLowerCase());
        return { ...sheet, name, n: i + 1 };
    });

    const quoteName = (name) => `'${esc(name).replace(/'/g, "''")}'`;
    const files = [
        ['[Content_Types].xml', `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
            + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            + '<Default Extension="xml" ContentType="application/xml"/>'
            + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            + prepared.map(s => `<Override PartName="/xl/worksheets/sheet${s.n}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')
            + '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            + '</Types>'],
        ['_rels/.rels', `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
            + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            + '</Relationships>'],
        ['xl/workbook.xml', `${XML_HEAD}<workbook xmlns="${NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">`
            + `<sheets>${prepared.map(s => `<sheet name="${esc(s.name)}" sheetId="${s.n}" r:id="rId${s.n}"/>`).join('')}</sheets>`
            + `<definedNames>${prepared.map(s =>
                `<definedName name="_xlnm._FilterDatabase" localSheetId="${s.n - 1}" hidden="1">${quoteName(s.name)}!$A$1:$${colName(s.columns.length - 1)}$${s.rows.length + 1}</definedName>`).join('')}</definedNames>`
            + '</workbook>'],
        ['xl/_rels/workbook.xml.rels', `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
            + prepared.map(s => `<Relationship Id="rId${s.n}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${s.n}.xml"/>`).join('')
            + `<Relationship Id="rId${prepared.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
            + '</Relationships>'],
        ['xl/styles.xml', STYLES],
        ...prepared.map(s => [`xl/worksheets/sheet${s.n}.xml`, sheetXml(s.columns, s.rows)]),
    ].map(([name, xml]) => ({ name, data: enc.encode(xml) }));

    const blob = await buildZip(files);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
