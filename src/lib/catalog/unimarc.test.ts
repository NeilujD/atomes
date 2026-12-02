import { describe, expect, test } from 'vitest';
import { publishedYear, recordFor, unimarcFacts, unimarcRecords } from './unimarc';

// One BnF record with only a title in 200 $a and a date, as BnF SRU serves it.
const record = (title: string, h = '') =>
  unimarcRecords(`<mxc:record>
    <mxc:datafield tag="200" ind1="1" ind2=" "><mxc:subfield code="a">${title}</mxc:subfield>${h && `<mxc:subfield code="h">${h}</mxc:subfield>`}</mxc:datafield>
    <mxc:datafield tag="214" ind1=" " ind2="1"><mxc:subfield code="c">Glénat</mxc:subfield><mxc:subfield code="d">DL 2026</mxc:subfield></mxc:datafield>
  </mxc:record>`)[0];

describe('UNIMARC publisher', () => {
  test('a joint imprint (two 210 $c) names both publishers (ADR 0010, amendment 2026-12-02)', () => {
    // Dragon Ball 7, 1994: "Grenoble : Comics-USA : Glénat".
    const joint = unimarcRecords(`<mxc:record>
      <mxc:datafield tag="200" ind1="1" ind2=" "><mxc:subfield code="a">La menace</mxc:subfield></mxc:datafield>
      <mxc:datafield tag="210" ind1=" " ind2=" "><mxc:subfield code="a">Grenoble</mxc:subfield><mxc:subfield code="c">Comics-USA</mxc:subfield><mxc:subfield code="c">Glénat</mxc:subfield><mxc:subfield code="d">1994</mxc:subfield></mxc:datafield>
    </mxc:record>`)[0];

    expect(unimarcFacts(joint, 'BnF').publisher).toBe('Comics-USA / Glénat');
    expect(unimarcFacts(record('One Piece'), 'BnF').publisher).toBe('Glénat');
  });

  test('of two records of one ISBN, the one with the most pages counts', () => {
    // BnF gives 2-87695-205-X to a 90-page Comics USA album and to Dragon Ball 1 (ca 182 p.).
    const records = unimarcRecords(`<root><mxc:record>
      <mxc:datafield tag="010" ind1=" " ind2=" "><mxc:subfield code="a">2-8769-5205-X</mxc:subfield></mxc:datafield>
      <mxc:datafield tag="200" ind1="1" ind2=" "><mxc:subfield code="a">Le nuage supersonique</mxc:subfield></mxc:datafield>
      <mxc:datafield tag="215" ind1=" " ind2=" "><mxc:subfield code="a">[90] p.</mxc:subfield></mxc:datafield>
    </mxc:record><mxc:record>
      <mxc:datafield tag="010" ind1=" " ind2=" "><mxc:subfield code="a">2-8769-5205-X</mxc:subfield></mxc:datafield>
      <mxc:datafield tag="200" ind1="1" ind2=" "><mxc:subfield code="a">Sangoku</mxc:subfield></mxc:datafield>
      <mxc:datafield tag="215" ind1=" " ind2=" "><mxc:subfield code="a">Non paginé [ca 182 p.]</mxc:subfield></mxc:datafield>
    </mxc:record></root>`);

    expect(unimarcFacts(recordFor(records, '9782876952058')!, 'BnF').title).toBe('Sangoku');
  });
});

describe('UNIMARC Series and Volume', () => {
  test.each([
    ['One Piece - Édition originale - Tome 113', 'One Piece', [113]],
    ['Spy x Family - Tome 16', 'Spy x Family', [16]],
    ['Dragon Ball Super - Tomes 1-2', 'Dragon Ball Super', [1, 2]],
  ])('a title ending in a Volume, before publication: "%s"', (title, series, volumes) => {
    expect(unimarcFacts(record(title), 'BnF')).toMatchObject({ title, series: { title: series }, volumes });
  });

  test('a title with no Volume is no Series ("One Piece 113 : coffre au trésor" is a box set)', () => {
    const facts = unimarcFacts(record('One Piece 113'), 'BnF');

    expect([facts.series, facts.volumes]).toEqual([undefined, undefined]);
  });

  test('200 $h stays the Volume of the Series named in 200 $a', () => {
    expect(unimarcFacts(record('One Piece', '112'), 'BnF')).toMatchObject({ series: { title: 'One Piece' }, volumes: [112] });
  });

  test('200 $h "Tomes 1-2" is an omnibus of Volumes 1 and 2 of the Series named in 200 $a', () => {
    expect(unimarcFacts(record('Dragon ball super', 'Tomes 1-2'), 'BnF')).toMatchObject({ series: { title: 'Dragon ball super' }, volumes: [1, 2] });
  });

  test('200 $h numbers the story of 200 $a, not the Series of 461, when the titles differ', () => {
    // Les chefs-d'oeuvre de Lovecraft: "Le cauchemar d'Innsmouth, Tome 1" is no Volume 1 of the Series.
    const innsmouth1 = unimarcRecords(`<mxc:record>
      <mxc:datafield tag="200" ind1="1" ind2=" "><mxc:subfield code="a">Le cauchemar d'Innsmouth</mxc:subfield><mxc:subfield code="h">Tome 1</mxc:subfield></mxc:datafield>
      <mxc:datafield tag="461" ind1=" " ind2="0"><mxc:subfield code="0">45640001</mxc:subfield><mxc:subfield code="t">Les chefs-d'oeuvre de Lovecraft</mxc:subfield></mxc:datafield>
    </mxc:record>`)[0];

    expect(unimarcFacts(innsmouth1, 'BnF')).toMatchObject({
      series: { title: "Les chefs-d'oeuvre de Lovecraft", bnfId: '45640001' },
      volumes: undefined,
      volumeTitle: "Le cauchemar d'Innsmouth, Tome 1",
    });
  });

  test('the year of publication comes from 214 $d', () => {
    expect(publishedYear(record('One Piece'))).toBe(2026);
  });
});

// 215 `$a` as the recorded BnF and SUDOC answers hold it (CORE-152).
const described = (extent: string) =>
  unimarcRecords(`<mxc:record>
    <mxc:datafield tag="200" ind1="1" ind2=" "><mxc:subfield code="a">One Piece</mxc:subfield></mxc:datafield>
    <mxc:datafield tag="215" ind1=" " ind2=" "><mxc:subfield code="a">${extent}</mxc:subfield><mxc:subfield code="d">18 cm</mxc:subfield></mxc:datafield>
  </mxc:record>`)[0];

describe('UNIMARC page count (215 $a)', () => {
  test.each([
    ['1 vol. (192 p.)', 192],
    ['192 p.', 192],
    ['1 vol. (non paginé [ca 200] p.)', 200],
    ['1 vol. (12, 180 p.)', 192],
    ['1 vol. (180 p.-[4] dépl.)', 180],
    ['1 vol. (non paginé [208 p.])', 208],
    ['1 volume 210 p', 210],
    ['1 volume (700 pages)', 700],
    ['1 vol. [46 p.]', 46],
    ['2 vol. (176, 181p.)', 357],
    ['1 vol. (48 p.-[16] p. de pl.)', 48],
    ['1 vol.', undefined],
    ['1 vol. (non paginé)', undefined],
    ['Shonen manga', undefined],
    ['3 DVD vidéo monofaces simple couche zone 2 (6 h 51 min)', undefined],
  ])('"%s" gives %s pages', (extent, pages) => {
    expect(unimarcFacts(described(extent), 'BnF').pages).toBe(pages);
  });

  test('a record with no 215 has no page count', () => {
    expect(unimarcFacts(record('One Piece'), 'BnF').pages).toBeUndefined();
  });
});

describe('UNIMARC release day (spike 0007)', () => {
  const dated = (d210: string, d214?: string) =>
    unimarcRecords(`<mxc:record>
      <mxc:datafield tag="200" ind1="1" ind2=" "><mxc:subfield code="a">Shiba Inu Rooms - vol. 05</mxc:subfield></mxc:datafield>
      <mxc:datafield tag="210" ind1=" " ind2=" "><mxc:subfield code="c">Bamboo édition</mxc:subfield><mxc:subfield code="d">${d210}</mxc:subfield></mxc:datafield>
      ${d214 ? `<mxc:datafield tag="214" ind1=" " ind2="1"><mxc:subfield code="d">${d214}</mxc:subfield></mxc:datafield>` : ''}
    </mxc:record>`)[0];

  test('a DD/MM/YYYY day in 210 $d is the release day; the year stays', () => {
    expect(unimarcFacts(dated('02/12/2026'), 'BnF')).toMatchObject({ releaseDay: '2026-12-02', year: 2026 });
  });

  test('214 $d comes before 210 $d, as for the year', () => {
    expect(unimarcFacts(dated('2026', '23/09/2026'), 'BnF').releaseDay).toBe('2026-09-23');
  });

  test.each(['DL 2026', '11/2026', '31/02/2026', '12/31/2026'])('"%s" gives no release day', (d) => {
    expect(unimarcFacts(dated(d), 'BnF').releaseDay).toBeUndefined();
  });
});
