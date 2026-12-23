"""Writes the sample inputs for the document viewers. Run: python3 tests/fixtures/docs/make.py
Needs reportlab, pypdf, python-docx and pillow. pandoc and textutil fill in the rest."""
import io, os, struct, subprocess, zipfile, zlib, random
from pathlib import Path
from PIL import Image, ImageDraw
from reportlab.lib.pagesizes import A4, landscape
from reportlab.pdfgen import canvas
from pypdf import PdfReader, PdfWriter

here = Path(__file__).parent
os.chdir(here)

def picture(w=480, h=300, text='tidal range', fmt='PNG', hue=(28, 95, 196)):
    im = Image.new('RGB', (w, h), (241, 245, 244))
    d = ImageDraw.Draw(im)
    for x in range(0, w, 6):
        y = h / 2 + (h / 3) * __import__('math').sin(x / 37)
        d.rectangle([x, y, x + 4, h], fill=hue)
    d.text((14, 12), text, fill=(13, 31, 42))
    b = io.BytesIO(); im.save(b, fmt); return b.getvalue()

PNG = picture(); JPG = picture(fmt='JPEG', text='second plate', hue=(61, 156, 72))

# ---- pdf
def pdf():
    c = canvas.Canvas('report.pdf', pagesize=A4)
    c.setTitle('Harbour report'); c.setAuthor('Survey office')
    for n in range(1, 13):
        c.bookmarkPage(f'p{n}'); c.addOutlineEntry(f'Part {n}', f'p{n}', 0 if n % 3 == 1 else 1)
        c.setFont('Helvetica-Bold', 22); c.drawString(72, 760, f'Part {n}. Tide and depth')
        c.setFont('Times-Roman', 12)
        for i in range(28): c.drawString(72, 720 - i * 18, f'Line {i + 1} of part {n}: the gauge read {n * 7 + i} centimetres at low water.')
        if n == 1:
            c.drawImage(__import__('reportlab.lib.utils', fromlist=['ImageReader']).ImageReader(io.BytesIO(PNG)), 72, 60, 240, 150)
            c.linkURL('https://example.com/tides', (72, 715, 300, 735)); c.linkRect('', 'p5', (72, 697, 300, 712), relative=0)
        c.showPage()
    c.setPageSize(landscape(A4)); c.setFont('Courier', 14); c.drawString(72, 400, 'A landscape page at the end'); c.showPage()
    c.save()
    w = PdfWriter(); w.append('report.pdf'); w.encrypt('tide', algorithm='AES-256'); w.write('locked.pdf')
    w = PdfWriter(); w.append(PdfReader('report.pdf'), pages=(0, 2)); w.add_js('app.alert("hello from the file");')
    w.add_attachment('readings.csv', b'hour,level\n1,20\n2,34\n'); w.add_attachment('setup.exe', b'MZ' + bytes(200)); w.write('active.pdf')
pdf()

def sh(*a, **k): subprocess.run(a, check=True, capture_output=True, **k)
def pack(name, files, first=None):
    with zipfile.ZipFile(name, 'w', zipfile.ZIP_DEFLATED) as z:
        if first: z.writestr(zipfile.ZipInfo(first[0]), first[1])
        for k, v in files.items(): z.writestr(k, v)
def repack(src, dst, change):
    files = {}
    with zipfile.ZipFile(src) as z:
        for n in z.namelist(): files[n] = z.read(n)
    change(files); pack(dst, files)

Path('plate.png').write_bytes(PNG); Path('second.jpg').write_bytes(JPG)
MD = r'''---
title: Harbour notes
author: Survey office
---

# Harbour notes

The survey ran for *three weeks*. Readings are in **centimetres** above datum, and `gauge_4` was replaced on day nine.[^1]

[^1]: The old gauge had drifted by two centimetres.

## Readings

| Station | Low | High |
|:--------|----:|-----:|
| North pier | 42 | 318 |
| Lock gate | 57 | 341 |
| Outer buoy | 12 | 296 |

## What to bring

1. Waders
2. A tape measure
   - fifty metres
   - not the short one
3. Dry socks

- [x] Tell the harbour office
- [ ] Return the key

> The tide does not wait, and neither does the ferry.

### Code

```python
def mean(levels):
    """Average, ignoring gaps."""
    ok = [x for x in levels if x is not None]
    return sum(ok) / len(ok)  # may divide by zero
```

![A plate](plate.png)

See [the tables](https://example.com/tables) or [jump to the readings](#readings). Emoji test, Ω ≈ ü 日本語.
'''
# ---- markdown, and what pandoc makes from it
def text():
    Path('notes.md').write_text(MD + '\n<script>alert(1)</script>\n\n![tracker](https://tracker.example/pixel.gif)\n')
    body = '\n'.join(MD.split('---', 2)[2:])
    for out in ('pandoc.docx', 'pandoc.odt', 'pandoc.epub', 'pandoc.fb2', 'pandoc.rtf', 'pandoc.pptx', 'pandoc.ipynb'):
        sh('pandoc', '-f', 'markdown', '-s', '-o', out, *(['--metadata', 'title=Harbour notes', '--metadata', 'author=Survey office']), input=body.encode())
    # A book with more than one chapter, a style sheet and links between chapters.
    chap = '\n\n'.join(f'# Chapter {n}\n\nOpening line of chapter {n}. See [the next one](#chapter-{n % 5 + 1}).\n\n' + '\n\n'.join(f'Paragraph {i}. The water was grey and the gulls were loud, and nobody on the quay said much about it.' for i in range(14)) + ('\n\n## A smaller heading\n\n![plate](plate.png)\n' if n == 2 else '') for n in range(1, 6))
    sh('pandoc', '-f', 'markdown', '-s', '--epub-cover-image=second.jpg', '--metadata', 'title=The quay', '-o', 'book.epub', input=chap.encode())
    sh('pandoc', '-f', 'markdown', '-s', '--metadata', 'title=The quay', '-o', 'book.fb2', input=chap.encode())
text()

# ---- word
def word():
    from docx import Document
    from docx.shared import Pt, RGBColor, Cm
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    d = Document(); d.core_properties.title = 'Mooring plan'; d.core_properties.author = 'Survey office'
    s = d.sections[0]; s.header.paragraphs[0].text = 'Mooring plan, draft 3'; s.footer.paragraphs[0].text = 'Survey office'
    d.add_heading('Mooring plan', 0)
    p = d.add_paragraph('Boats tie up in '); r = p.add_run('three rows'); r.bold = True; p.add_run(', and the '); r = p.add_run('outer row'); r.italic = True; r.font.color.rgb = RGBColor(0xB0, 0x2A, 0x1E); p.add_run(' floats.')
    p = d.add_paragraph('Centred line, larger'); p.alignment = WD_ALIGN_PARAGRAPH.CENTER; p.runs[0].font.size = Pt(18)
    for t in ('Check the cleats', 'Check the fenders'): d.add_paragraph(t, style='List Bullet')
    for t in ('Bow line first', 'Then the spring'): d.add_paragraph(t, style='List Number')
    t = d.add_table(rows=1, cols=3); t.style = 'Light Grid Accent 1'
    for c, x in zip(t.rows[0].cells, ('Berth', 'Length', 'Boat')): c.text = x
    for row in (('A1', '12 m', 'Tern'), ('A2', '9 m', 'Petrel'), ('B1', '15 m', 'Skua')):
        for c, x in zip(t.add_row().cells, row): c.text = x
    d.add_picture(io.BytesIO(PNG), width=Cm(9)); d.add_page_break(); d.add_heading('Second page', 1); d.add_paragraph('Text after the break. ' * 30)
    d.save('plan.docx')
    def bad(f):
        f['word/vbaProject.bin'] = b'\xd0\xcf\x11\xe0' + bytes(600)
        f['word/_rels/settings.xml.rels'] = b'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/attachedTemplate" Target="https://bad.example/t.dotm" TargetMode="External"/></Relationships>'
        f['[Content_Types].xml'] = f['[Content_Types].xml'].replace(b'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml', b'application/vnd.ms-word.document.macroEnabled.main+xml').replace(b'<Default Extension="xml"', b'<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/><Default Extension="xml"')
    repack('plan.docx', 'macro.docm', bad)
    sh('textutil', '-convert', 'doc', '-output', 'plan.doc', 'plan.docx')
    sh('textutil', '-convert', 'rtf', '-output', 'mac.rtf', 'plan.docx')
    sh('textutil', '-convert', 'odt', '-output', 'mac.odt', 'plan.docx')
    Path('hand.rtf').write_bytes(rb'''{\rtf1\ansi\ansicpg1252\deff0\uc1{\fonttbl{\f0\froman Times New Roman;}{\f1\fswiss Arial;}{\f2\fnil\fcharset204 Arial Cyr;}}
{\colortbl;\red176\green42\blue30;\red28\green95\blue196;\red255\green240\blue170;}{\info{\title Tide card}{\author Survey office}}
\paperw11906\pard\qc\f1\fs40\b Tide card\b0\par\pard\fs24\f0 Plain, {\b bold}, {\i italic}, {\ul underlined}, {\strike struck}, {\cf1 red}, {\cf2\fs32 big blue}, {\highlight3 marked}, x{\super 2} and H{\sub 2}O.\par
Accents: caf\'e9, \'93quoted\'94, euro \u8364?, Greek \u937?, {\f2 \'cf\'f0\'e8\'e2\'e5\'f2}.\par
\pard\qr Right aligned\par\pard\li720\fi-360 {\pntext\bullet\tab}First point\par{\pntext\bullet\tab}Second point\par\pard
\trowd\trgaph108\clcbpat3\cellx3000\cellx6000\pard\intbl\b Hour\b0\cell Level\cell\row\trowd\trgaph108\cellx3000\cellx6000\pard\intbl 06:00\cell 42\cell\row\pard\par
{\field{\*\fldinst{HYPERLINK "https://example.com/tide"}}{\fldrslt{\ul\cf2 a link}}}\par
{\pict\pngblip\picw480\pich300\picwgoal4800\pichgoal3000 ''' + PNG.hex().encode() + rb'}\par End.}')
word()

# ---- opendocument
NS = ' '.join(f'xmlns:{p}="urn:oasis:names:tc:opendocument:xmlns:{u}:1.0"' for p, u in dict(office='office', style='style', text='text', table='table', draw='drawing', presentation='presentation', meta='meta', number='datastyle', manifest='manifest').items()) + ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/"'
def odf():
    content = f'''<?xml version="1.0" encoding="UTF-8"?><office:document-content {NS} office:version="1.2"><office:automatic-styles>
<style:style style:name="P1" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:font-size="20pt" fo:font-weight="bold" fo:color="#1c5fc4"/></style:style>
<style:style style:name="T1" style:family="text"><style:text-properties fo:font-style="italic" fo:color="#b02a1e"/></style:style>
<style:style style:name="Ta" style:family="table-column"><style:table-column-properties style:column-width="6cm"/></style:style><style:style style:name="Tb" style:family="table-column"><style:table-column-properties style:column-width="3cm"/></style:style>
<style:style style:name="C1" style:family="table-cell"><style:table-cell-properties fo:background-color="#dfe9f7" fo:border="0.5pt solid #1c5fc4" fo:padding="0.1cm"/></style:style>
<style:style style:name="C2" style:family="table-cell"><style:table-cell-properties fo:border="0.5pt solid #9aa9b0" fo:padding="0.1cm"/></style:style>
<text:list-style style:name="L1"><text:list-level-style-number text:level="1" style:num-format="1" style:num-suffix="."/><text:list-level-style-bullet text:level="2" text:bullet-char="&#8211;"/></text:list-style>
</office:automatic-styles><office:body><office:text><text:tracked-changes><text:changed-region text:id="c1"/></text:tracked-changes>
<text:p text:style-name="P1">Lock keeper's log</text:p><text:h text:outline-level="1">Morning</text:h><text:p>Gate opened at six.<text:s text:c="3"/>Water <text:span text:style-name="T1">very high</text:span>.<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>Higher than last year.</text:p></text:note-body></text:note><office:annotation><dc:creator>Ansel</dc:creator><text:p>check this</text:p></office:annotation></text:p>
<text:list text:style-name="L1"><text:list-item><text:p>Open the sluice</text:p><text:list><text:list-item><text:p>slowly</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>Write it down</text:p></text:list-item></text:list>
<table:table><table:table-column table:style-name="Ta"/><table:table-column table:style-name="Tb" table:number-columns-repeated="2"/>
<table:table-row><table:table-cell table:style-name="C1"><text:p>Boat</text:p></table:table-cell><table:table-cell table:style-name="C1" table:number-columns-spanned="2"><text:p>In and out</text:p></table:table-cell><table:covered-table-cell/></table:table-row>
<table:table-row><table:table-cell table:style-name="C2"><text:p>Tern</text:p></table:table-cell><table:table-cell table:style-name="C2"><text:p>06:10</text:p></table:table-cell><table:table-cell table:style-name="C2"><text:p>06:40</text:p></table:table-cell></table:table-row></table:table>
<text:p><draw:frame svg:width="9cm" svg:height="5.6cm"><draw:image xlink:href="Pictures/a.png"/></draw:frame></text:p><text:p><draw:frame svg:width="3cm" svg:height="2cm"><draw:image xlink:href="https://remote.example/x.png"/></draw:frame></text:p><text:p>See <text:a xlink:href="https://example.com/lock">the lock page</text:a>.</text:p></office:text></office:body></office:document-content>'''
    man = f'<manifest:manifest {NS}><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/></manifest:manifest>'
    files = {'content.xml': content, 'META-INF/manifest.xml': man, 'Pictures/a.png': PNG, 'Basic/Standard/Module1.xml': '<x/>', 'meta.xml': f'<office:document-meta {NS}><office:meta><dc:title>Lock log</dc:title></office:meta></office:document-meta>'}
    pack('log.odt', files, ('mimetype', 'application/vnd.oasis.opendocument.text'))
    Path('log.fodt').write_text(content.replace('office:document-content', 'office:document').replace('office:version', 'office:mimetype="application/vnd.oasis.opendocument.text" office:version', 1))
    styles = f'''<office:document-styles {NS}><office:styles><style:style style:name="standard" style:family="graphic"><style:graphic-properties draw:stroke="solid" svg:stroke-color="#1c5fc4" draw:fill="solid" draw:fill-color="#dfe9f7"/><style:text-properties fo:font-size="18pt"/></style:style></office:styles><office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout><style:style style:name="Mdp1" style:family="drawing-page"><style:drawing-page-properties draw:fill="solid" draw:fill-color="#f7f5ee"/></style:style></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="PM1" draw:style-name="Mdp1"><draw:rect draw:style-name="standard" svg:width="28cm" svg:height="0.5cm" svg:x="0cm" svg:y="15.25cm"/></style:master-page></office:master-styles></office:document-styles>'''
    page = lambda n, body: f'<draw:page draw:name="p{n}" draw:master-page-name="Default">{body}</draw:page>'
    title = lambda t: f'<draw:frame presentation:class="title" draw:style-name="t" svg:width="24cm" svg:height="2.5cm" svg:x="2cm" svg:y="1cm"><draw:text-box><text:p text:style-name="PT">{t}</text:p></draw:text-box></draw:frame>'
    odp = f'''<office:document-content {NS}><office:automatic-styles><style:style style:name="t" style:family="graphic"><style:graphic-properties draw:stroke="none" draw:fill="none" draw:textarea-vertical-align="middle"/></style:style><style:style style:name="PT" style:family="paragraph"><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:font-size="36pt" fo:color="#1c5fc4"/></style:style><style:style style:name="PB" style:family="paragraph"><style:text-properties fo:font-size="20pt"/></style:style></office:automatic-styles><office:body><office:presentation>
{page(1, title("Lock works") + '<draw:frame draw:style-name="t" svg:width="12cm" svg:height="6cm" svg:x="2cm" svg:y="5cm"><draw:text-box><text:list><text:list-item><text:p text:style-name="PB">Drain the chamber</text:p></text:list-item><text:list-item><text:p text:style-name="PB">Lift the gate</text:p></text:list-item></text:list></draw:text-box></draw:frame><draw:frame svg:width="10cm" svg:height="6.2cm" svg:x="16cm" svg:y="5cm"><draw:image xlink:href="Pictures/a.png"/></draw:frame><presentation:notes><draw:frame><draw:text-box><text:p>Mention the crane hire.</text:p></draw:text-box></draw:frame></presentation:notes>')}
{page(2, title("Shapes") + '<draw:custom-shape draw:style-name="standard" svg:width="6cm" svg:height="3cm" svg:x="2cm" svg:y="5cm"><text:p>Pump</text:p><draw:enhanced-geometry draw:type="rectangle"/></draw:custom-shape><draw:ellipse draw:style-name="standard" svg:width="5cm" svg:height="3cm" svg:x="16cm" svg:y="5cm"><text:p>Basin</text:p></draw:ellipse><draw:line draw:style-name="standard" svg:x1="8cm" svg:y1="6.5cm" svg:x2="16cm" svg:y2="6.5cm"/>')}</office:presentation></office:body></office:document-content>'''
    pack('works.odp', {'content.xml': odp, 'styles.xml': styles, 'META-INF/manifest.xml': man, 'Pictures/a.png': PNG}, ('mimetype', 'application/vnd.oasis.opendocument.presentation'))
odf()

# ---- powerpoint: pandoc's layouts and master, with hand-written slides
def slides():
    A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
    E = 9525
    def sp(i, x, y, w, h, geo='rect', fill='<a:solidFill><a:schemeClr val="accent1"/></a:solidFill>', text='', extra='', rot=0):
        return f'<p:sp><p:nvSpPr><p:cNvPr id="{i}" name="s{i}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm rot="{rot * 60000}"><a:off x="{x * E}" y="{y * E}"/><a:ext cx="{w * E}" cy="{h * E}"/></a:xfrm><a:prstGeom prst="{geo}"><a:avLst/></a:prstGeom>{fill}{extra}</p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="1400"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:rPr><a:t>{text}</a:t></a:r></a:p></p:txBody></p:sp>'
    def slide(title, body): return f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:sld {A}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>{title}</a:t></a:r></a:p></p:txBody></p:sp>{body}</p:spTree></p:cSld></p:sld>'.encode()
    geos = ['roundRect', 'ellipse', 'triangle', 'diamond', 'rightArrow', 'chevron', 'star5', 'hexagon', 'can', 'cloud', 'wedgeRoundRectCallout', 'heart']
    shapes = ''.join(sp(10 + i, 60 + (i % 6) * 145, 190 + (i // 6) * 150, 120, 90, g, f'<a:solidFill><a:schemeClr val="accent{i % 6 + 1}"/></a:solidFill>', g[:10]) for i, g in enumerate(geos))
    shapes += sp(40, 60, 480, 200, 60, 'rect', '<a:gradFill><a:gsLst><a:gs pos="0"><a:srgbClr val="1C5FC4"/></a:gs><a:gs pos="100000"><a:srgbClr val="3D9C48"/></a:gs></a:gsLst><a:lin ang="0"/></a:gradFill>', 'gradient') + sp(41, 320, 480, 120, 60, 'rect', '<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="60000"/><a:lumOff val="40000"/></a:schemeClr></a:solidFill>', 'turned', rot=20)
    shapes += f'<p:grpSp><p:nvGrpSpPr><p:cNvPr id="50" name="g"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="{520 * E}" y="{470 * E}"/><a:ext cx="{200 * E}" cy="{80 * E}"/></a:xfrm><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></p:grpSpPr></p:grpSp>'.replace('</a:xfrm><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></p:grpSpPr>', f'<a:chOff x="0" y="0"/><a:chExt cx="{400 * E}" cy="{160 * E}"/></a:xfrm></p:grpSpPr>' + sp(51, 0, 0, 180, 160, 'rect', text='in a') + sp(52, 220, 0, 180, 160, 'ellipse', text='group'))
    shapes += f'<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="60" name="l"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr><a:xfrm><a:off x="{740 * E}" y="{480 * E}"/><a:ext cx="{150 * E}" cy="{60 * E}"/></a:xfrm><a:prstGeom prst="line"/><a:ln w="28575"><a:solidFill><a:srgbClr val="B02A1E"/></a:solidFill><a:tailEnd type="triangle"/></a:ln></p:spPr></p:cxnSp>'
    cell = lambda t: f'<a:tc><a:txBody><a:bodyPr/><a:p><a:r><a:rPr sz="1600"/><a:t>{t}</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc>'
    tbl = f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="t"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="{60 * E}" y="{190 * E}"/><a:ext cx="{420 * E}" cy="{160 * E}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"><a:tableStyleId>{{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="{210 * E}"/><a:gridCol w="{210 * E}"/></a:tblGrid>' + ''.join(f'<a:tr h="{40 * E}">{cell(a)}{cell(b)}</a:tr>' for a, b in (('Pump', 'Litres'), ('North', '420'), ('South', '390'), ('Spare', '0'))) + '</a:tbl></a:graphicData></a:graphic></p:graphicFrame>'
    tbl += f'<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="c"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="{520 * E}" y="{190 * E}"/><a:ext cx="{370 * E}" cy="{260 * E}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId9"/></a:graphicData></a:graphic></p:graphicFrame>'
    bul = f'<p:sp><p:nvSpPr><p:cNvPr id="3" name="b"/><p:cNvSpPr/><p:nvPr><p:ph idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>First level, from the layout</a:t></a:r></a:p><a:p><a:pPr lvl="1"/><a:r><a:t>Second level with </a:t></a:r><a:r><a:rPr b="1"/><a:t>bold</a:t></a:r><a:r><a:t> and </a:t></a:r><a:r><a:rPr i="1" u="sng"/><a:t>italic</a:t></a:r></a:p><a:p><a:pPr marL="457200" indent="-457200"><a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/></a:pPr><a:r><a:t>Numbered one</a:t></a:r></a:p><a:p><a:pPr marL="457200" indent="-457200"><a:buAutoNum type="arabicPeriod"/></a:pPr><a:r><a:t>Numbered two</a:t></a:r></a:p><a:p><a:pPr algn="r"><a:buNone/></a:pPr><a:r><a:rPr sz="1600"><a:solidFill><a:srgbClr val="B02A1E"/></a:solidFill></a:rPr><a:t>Right, red, no bullet</a:t></a:r></a:p></p:txBody></p:sp>'
    pt = lambda xs: ''.join(f'<c:pt idx="{i}"><c:v>{x}</c:v></c:pt>' for i, x in enumerate(xs))
    chart = f'<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" {A}><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Flow by month</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:ser><c:tx><c:strRef><c:strCache>{pt(["Litres"])}</c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache>{pt(["Jan", "Feb", "Mar"])}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache>{pt([410, 380.5, 450])}</c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>'
    def change(f):
        names = sorted((n for n in f if n.startswith('ppt/slides/slide')), key=lambda n: int(''.join(c for c in n if c.isdigit())))
        use = [n for n in names if b'Title and Content' in f[[x for x in ['ppt/slideLayouts/slideLayout2.xml'] if x in f][0]]][:4]
        for n, x in zip(use[1:4], (slide('Bullets from the layout', bul), slide('Preset shapes', shapes), slide('Table and chart', tbl))):
            f[n] = x
            r = 'ppt/slides/_rels/' + n.split('/')[-1] + '.rels'
            f[r] = b'<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout2.xml"/><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart1.xml"/></Relationships>'
        f['ppt/charts/chart1.xml'] = chart.encode()
    repack('pandoc.pptx', 'deck.pptx', change)
slides()

# ---- books and comics
def pdb(name, records, kind=b'BOOKMOBI'):
    head = name.encode()[:31].ljust(32, b'\0') + struct.pack('>HHIIIIII', 0, 0, 0, 0, 0, 0, 0, 0) + kind + struct.pack('>IIH', 0, 0, len(records))
    at = len(head) + 8 * len(records) + 2; out = head
    for i, r in enumerate(records): out += struct.pack('>II', at, i); at += len(r)
    return out + b'\0\0' + b''.join(records)
def lz77(b):
    out = bytearray(); i = 0
    while i < len(b):
        best = 0
        for k in range(10, 2, -1):
            j = b.rfind(b[i:i + k], max(0, i - 2047), i + k - 1) if i + k <= len(b) else -1
            if j >= 0 and j < i: best = k; back = i - j; break
        if best: out += struct.pack('>H', 0x8000 | back << 3 | best - 3); i += best
        elif b[i] == 32 and i + 1 < len(b) and 0x40 <= b[i + 1] < 0x80: out.append(b[i + 1] ^ 0x80); i += 2
        elif b[i] == 0 or 9 <= b[i] < 0x80: out.append(b[i]); i += 1
        else: out += bytes([1, b[i]]); i += 1
    return bytes(out)
def mobi(name, html, title, version=6, crypt=0, images=()):
    html = html.encode(); recs = [html[i:i + 4096] for i in range(0, len(html), 4096)]
    exth = b''
    for k, v in ((100, b'Survey office'), (503, title.encode()), (201, struct.pack('>I', 0))): exth += struct.pack('>II', k, len(v) + 8) + v
    exth = b'EXTH' + struct.pack('>II', len(exth) + 12, 3) + exth
    h = bytearray(248); h[0:16] = struct.pack('>HHIHHHH', 2, 0, len(html), len(recs), 4096, crypt, 0); h[16:20] = b'MOBI'
    struct.pack_into('>IIII', h, 20, 232, 2, 65001, 1); struct.pack_into('>I', h, 36, version); struct.pack_into('>I', h, 108, len(recs) + 1); struct.pack_into('>I', h, 128, 0x40)
    struct.pack_into('>II', h, 84, 248 + len(exth), len(title))
    Path(name).write_bytes(pdb(title, [bytes(h) + exth + title.encode() + bytes(8)] + [lz77(r) for r in recs] + list(images)))
def books():
    para = '<p>The keeper wrote the time down, then the level, then his name — as he had for years.</p>'
    chap = [f'<h2>Chapter {n}</h2>' + para * 20 + ('<img recindex="00002" />' if n == 2 else '') for n in range(1, 5)]
    body = '<mbp:pagebreak/>'.join(chap)
    link = '<html><head><guide></guide></head><body><p><a filepos=0000000000>Jump to chapter 3</a></p><mbp:pagebreak/>'
    full = link + body + '</body></html>'
    pos = len(full[:full.index('<h2>Chapter 3')].encode()); full = full.replace('filepos=0000000000', f'filepos={pos:010d}')
    mobi('keeper.mobi', full, 'The keeper', images=(JPG, PNG)); mobi('locked.azw', full, 'Locked book', crypt=2)
    k8 = '<?xml version="1.0"?><html><head><title>x</title></head><body>' + ''.join(f'<h1 id="c{n}">Part {n}</h1>' + para * 12 + ('<img src="kindle:embed:0002?mime=image/png"/>' if n == 1 else '') for n in range(1, 4)) + '</body></html>'
    mobi('keeper.azw3', k8, 'The keeper, new', version=8, images=(JPG, PNG))
    Path('plain.pdb').write_bytes(pdb('Plain', [struct.pack('>HHIHHHH', 2, 0, 900, 1, 4096, 0, 0), lz77(b'Just words in a Palm file.\nSecond line.\n' * 20)], b'TEXtREAd'))
    pages = {f'pages/p{n}.png': picture(600, 900, f'page {n}', hue=(40 + n * 15, 95, 160)) for n in range(1, 13)}
    info = '<ComicInfo><Series>Gulls</Series><Number>4</Number><Title>Low water</Title><Writer>N. Roe</Writer></ComicInfo>'
    pack('gulls.cbz', {**pages, 'ComicInfo.xml': info})
    import tarfile
    with tarfile.open('gulls.cbt', 'w') as t:
        for k, v in pages.items(): i = tarfile.TarInfo(k); i.size = len(v); t.addfile(i, io.BytesIO(v))
    pack('letter.pages', {'Index/Document.iwa': bytes(100), 'preview.jpg': JPG, 'Data/a.png': PNG}); pack('talk.key', {'Index.zip': bytes(30), 'QuickLook/Preview.pdf': Path('report.pdf').read_bytes()}); pack('bare.pages', {'Index/Document.iwa': bytes(100)})
books()

# ---- web, notebook, small text formats
def small():
    Path('page.html').write_text('''<!DOCTYPE html><html><head><title>Harbour page</title><style>body{font-family:Georgia;margin:40px;background:#f7f5ee} h1{color:#1c5fc4} .box{border:1px solid #999;padding:12px;width:60%}</style><script>document.body.innerHTML='ran'</script><script src="https://cdn.example/x.js"></script><link rel="stylesheet" href="https://cdn.example/x.css"></head><body onload="alert(1)"><h1>Harbour page</h1><p><a href="#end">Go to the end</a> or <a href="https://example.com/">out</a></p><div class="box">Styled box</div><img src="https://tracker.example/p.gif" width="1" height="1"><form action="https://bad.example"><input name="u"> <input type="password"><button>Sign in</button></form><iframe src="https://frame.example"></iframe><div style="height:1200px"></div><h2 id="end">The end</h2></body></html>''')
    b64 = __import__('base64').encodebytes(PNG).decode()
    Path('saved.mhtml').write_text(f'''From: <Saved by Blink>\r\nSnapshot-Content-Location: https://example.com/tide\r\nSubject: Tide\r\nMIME-Version: 1.0\r\nContent-Type: multipart/related; type="text/html"; boundary="--b1"\r\n\r\n----b1\r\nContent-Type: text/html\r\nContent-Transfer-Encoding: quoted-printable\r\nContent-Location: https://example.com/tide\r\n\r\n<html><head><link rel=3D"stylesheet" href=3D"https://example.com/s.css"></head><body><h1>Saved t=\r\nide page</h1><img src=3D"https://example.com/a.png"></body></html>\r\n----b1\r\nContent-Type: text/css\r\nContent-Location: https://example.com/s.css\r\n\r\nh1 {{ color: #b02a1e; font-family: Georgia }}\r\n----b1\r\nContent-Type: image/png\r\nContent-Transfer-Encoding: base64\r\nContent-Location: https://example.com/a.png\r\n\r\n{b64}\r\n----b1--\r\n''', newline='')
    import nbformat.v4 as v
    out = v.new_output
    nb = v.new_notebook(cells=[v.new_markdown_cell('# Gauge study\n\nMean level by **station**.'), v.new_code_cell('import pandas as pd\ndf = pd.read_csv("levels.csv")\ndf.head()', execution_count=1, outputs=[out('stream', text='reading 3 rows\n'), out('execute_result', execution_count=1, data={'text/html': '<table><tr><th>station</th><th>mean</th></tr><tr><td>north</td><td>181</td></tr></table><script>x()</script>', 'text/plain': 'x'})]), v.new_code_cell('df.plot()', execution_count=3, outputs=[out('display_data', data={'image/png': b64, 'text/plain': '<Figure>'})]), v.new_code_cell('1 / 0', execution_count=2, outputs=[out('error', ename='ZeroDivisionError', evalue='division by zero', traceback=['\x1b[0;31mZeroDivisionError\x1b[0m: division by zero'])])], metadata={'kernelspec': {'display_name': 'Python 3', 'language': 'python', 'name': 'python3'}, 'language_info': {'name': 'python', 'version': '3.12'}})
    __import__('nbformat').write(nb, 'study.ipynb')
    Path('people.vcf').write_text('BEGIN:VCARD\r\nVERSION:3.0\r\nN:Marsh;Imogen;;Dr;\r\nFN:Dr Imogen Marsh\r\nORG:Survey office;Tides\r\nTITLE:Hydrographer\r\nTEL;TYPE=CELL:+44 20 7946 0101\r\nEMAIL;TYPE=WORK:imogen@example.com\r\nADR;TYPE=WORK:;;1 Quay Street;Port Ellis;;AB1 2CD;UK\r\nBDAY:1984-03-09\r\nNOTE:Prefers email\\, not calls.\\nSecond line.\r\nPHOTO;ENCODING=b;TYPE=PNG:' + b64.replace('\n', '\r\n ').rstrip() + '\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:2.1\r\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=B6rg\r\nTEL;HOME;VOICE:030 1234\r\nEND:VCARD\r\nBEGIN:VCARD\r\nVERSION:4.0\r\nFN:Harbour desk\r\nTEL:tel:+44-20-7946-0102\r\nPHOTO:https://photos.example/x.jpg\r\nEND:VCARD\r\n', newline='')
    ev = lambda s, a, b, x='': f'BEGIN:VEVENT\r\nSUMMARY:{s}\r\nDTSTART{a}\r\nDTEND{b}\r\n{x}END:VEVENT\r\n'
    Path('tides.ics').write_text('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Survey//EN\r\nX-WR-CALNAME:Harbour\r\n' + ev('Spring tide', ';VALUE=DATE:20260321', ';VALUE=DATE:20260323') + ev('Gauge check', ':20260115T093000Z', ':20260115T101500Z', 'RRULE:FREQ=MONTHLY;BYDAY=3TH;COUNT=6\r\nLOCATION:North pier\\, hut 2\r\nDESCRIPTION:Bring the long tape and the \r\n spare battery.\r\nORGANIZER;CN=Imogen Marsh:mailto:imogen@example.com\r\nATTENDEE;CN=Joerg;PARTSTAT=ACCEPTED:mailto:j@example.com\r\nBEGIN:VALARM\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\n') + ev('Dredging', ';TZID=Europe/London:20260202T080000', ';TZID=Europe/London:20260204T170000') + 'END:VCALENDAR\r\n', newline='')
    lines = ['The tide is out.', 'It will be back.', '<i>It always is.</i>']
    Path('talk.srt').write_text('\n'.join(f'{i + 1}\n00:00:{i * 4:02d},000 --> 00:00:{i * 4 + 3:02d},500\n{t}\n' for i, t in enumerate(lines)))
    Path('talk.vtt').write_text('WEBVTT\n\nNOTE hello\n\n' + '\n'.join(f'00:{i * 4:02d}.000 --> 00:{i * 4 + 3:02d}.500 align:start\n<v Keeper>{t}\n' for i, t in enumerate(lines)))
    Path('talk.ass').write_text('[Script Info]\nTitle: Tide\n\n[V4+ Styles]\nFormat: Name\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n' + ''.join(f'Dialogue: 0,0:00:0{i * 3}.00,0:00:0{i * 3 + 2}.50,Default,Keeper,0,0,0,,{{\\i1}}One, two\\Nline {i}\n' for i in range(3)))
    Path('song.lrc').write_text('[ti:Low water]\n[ar:The Gulls]\n[00:01.20]First line\n[00:05.00][00:15.00]Chorus\n'); Path('talk.sbv').write_text('0:00:01.000,0:00:03.000\nFirst line\n\n0:00:04.000,0:00:06.000\nSecond\nline\n')
    Path('fix.patch').write_text('From 1234 Mon Sep 17 00:00:00 2001\nSubject: [PATCH] Fix the gauge\n\n---\ndiff --git a/src/gauge.py b/src/gauge.py\nindex 1..2 100644\n--- a/src/gauge.py\n+++ b/src/gauge.py\n@@ -1,5 +1,6 @@ def mean(levels):\n def mean(levels):\n-    return sum(levels) / len(levels)\n+    ok = [x for x in levels if x]\n+    return sum(ok) / len(ok)\n \n # end\n--- not a header\n+++ not one either\ndiff --git a/old.txt b/new.txt\nsimilarity index 100%\nrename from old.txt\nrename to new.txt\ndiff --git a/a.png b/a.png\nnew file mode 100644\nBinary files /dev/null and b/a.png differ\n'.replace('@@ -1,5 +1,6 @@', '@@ -1,5 +1,6 @@'))
small()

# ---- mail
def mail():
    from email.message import EmailMessage
    def one(subject, date):
        m = EmailMessage(); m['From'] = 'Imogen Marsh <imogen@example.com>'; m['To'] = 'desk@example.com'; m['Subject'] = subject; m['Date'] = date; return m
    m = one('Gauge replaced — Müller', 'Thu, 15 Jan 2026 09:30:00 +0000'); m['Reply-To'] = 'other@elsewhere.example'
    m.set_content('The gauge was replaced.\n\nSee https://example.com/gauge\n')
    m.add_alternative('<html><body><h2 style="color:#1c5fc4">Gauge replaced</h2><p>The gauge was replaced. <a href="https://login.bad.example/x">https://www.mybank.com</a> and <a href="https://example.com/">a normal link</a>.</p><img src="cid:plate"><img src="https://tracker.example/open.gif" width="1" height="1"><script>x()</script></body></html>', subtype='html')
    m.get_payload()[1].add_related(PNG, 'image', 'png', cid='<plate>')
    m.add_attachment(b'hour,level\n1,20\n', maintype='text', subtype='csv', filename='readings.csv'); m.add_attachment(b'MZ' + bytes(100), maintype='application', subtype='octet-stream', filename='invoice.pdf.exe')
    Path('gauge.eml').write_bytes(bytes(m))
    box = b''
    for i in range(1, 6):
        k = one(f'Daily note {i}', f'Fri, {15 + i} Jan 2026 08:00:00 +0000'); k.set_content(f'Level note number {i}.\n>From the pier: all well.\n'); box += b'From imogen@example.com Fri Jan 16 08:00:00 2026\n' + bytes(k) + b'\n'
    Path('notes.mbox').write_bytes(box)
mail()
subprocess.run(['node', 'make-ole.mjs'], check=True)
for n in ('plate.png', 'second.jpg'): os.remove(n)

# ---- a PDF that needs a character map and the JPEG 2000 decoder
def hard():
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.cidfonts import UnicodeCIDFont
    from pypdf.generic import StreamObject, NameObject, NumberObject, DictionaryObject
    pdfmetrics.registerFont(UnicodeCIDFont('HeiseiMin-W3'))
    c = canvas.Canvas('hard.pdf', pagesize=(420, 420)); c.setFont('HeiseiMin-W3', 28); c.drawString(40, 360, '\u6f6e\u4f4d\u306e\u8a18\u9332'); c.showPage(); c.save()
    w = PdfWriter(); w.append('hard.pdf'); page = w.pages[0]
    im = Image.open(io.BytesIO(PNG)); b = io.BytesIO(); im.save(b, 'JPEG2000')
    x = StreamObject(); x._data = b.getvalue(); x.update({NameObject('/Type'): NameObject('/XObject'), NameObject('/Subtype'): NameObject('/Image'), NameObject('/Width'): NumberObject(480), NameObject('/Height'): NumberObject(300), NameObject('/ColorSpace'): NameObject('/DeviceRGB'), NameObject('/BitsPerComponent'): NumberObject(8), NameObject('/Filter'): NameObject('/JPXDecode')})
    page['/Resources'][NameObject('/XObject')] = DictionaryObject({NameObject('/J'): w._add_object(x)})
    s = StreamObject(); s._data = page['/Contents'].get_object().get_data() + b'\nq 320 0 0 200 40 80 cm /J Do Q\n'; page[NameObject('/Contents')] = w._add_object(s)
    w.write('hard.pdf')
hard()
