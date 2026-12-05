// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, describe, expect, test } from 'vitest';
import type { ReportAnswer, ReportSent, ReportSources } from '../lib/library/report-client';
import { ReportVolume } from './ReportVolume';

// Shiba Inu Rooms 1 (Bamboo): its Edition Line holds Volumes 1 and 2 in shops.
const line = '9791041115341';
const unknownIsbn = '9791099999993';

afterEach(cleanup);

function sheetFor(answer: ReportAnswer = { failed: true }) {
  const sent: ReportSent[] = [];
  const sources: ReportSources = {
    list: () => Promise.resolve([]),
    send: (report) => {
      sent.push(report);
      return Promise.resolve(answer);
    },
    withdraw: () => Promise.resolve(true),
  };
  render(<ReportVolume line={line} kind="out" volume={3} inShops={[1, 2]} onSent={() => undefined} onClose={() => undefined} sources={sources} />);
  return { sent };
}

const fill = (label: string, value: string) => fireEvent.input(screen.getByLabelText(label, { exact: true }), { target: { value } });

describe('Report a Volume', () => {
  test('refuses a Volume the Edition Line already holds in shops, and sends nothing', async () => {
    const { sent } = sheetFor();
    fill('Volume number', '2');
    fill('ISBN', unknownIsbn);

    fireEvent.click(screen.getByRole('button', { name: 'Send the report' }));

    expect(await screen.findByText('Volume 2 is already in this Edition Line.')).toBeTruthy();
    expect(sent).toEqual([]);
  });

  test('says so too when the server refuses it: the Catalog learned of the Volume meanwhile', async () => {
    const { sent } = sheetFor({ inShops: true });
    fill('Volume number', '3');
    fill('ISBN', unknownIsbn);

    fireEvent.click(screen.getByRole('button', { name: 'Send the report' }));

    await waitFor(() => expect(sent).toHaveLength(1));
    expect(await screen.findByText('Volume 3 is already in this Edition Line.')).toBeTruthy();
  });
});
