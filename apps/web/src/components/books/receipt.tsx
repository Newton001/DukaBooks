'use client';
import { c2, qf, stamp, type Tx } from '@duka/ledger';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  bluetoothSupported,
  escposBytes,
  printBluetooth,
  receiptText,
  type PaperWidth,
  type ReceiptData,
} from '@/lib/files/escpos';
import { Box, Btn, Seg, useB, useToast } from './kit';
import { useBooks } from './provider';
import { itemOf, payName } from './shared';

/** Builds the receipt for a sale, credit note or payment received. */
export function useReceipt() {
  const b = useBooks();
  const t = useB();
  return (tx: Tx, extra: { tendered?: number } = {}): ReceiptData => {
    const s = b.book.settings;
    const base = {
      shop: b.org.name,
      pin: s.pin,
      phone: s.phone,
      address: s.address,
      no: tx.no || t('pendingNo'),
      when: stamp(tx.ts, b.timeZone),
      footer: t('receipt.thanks'),
    };
    if (tx.type === 'sale' || tx.type === 'creditnote') {
      const total =
        b.R.der[tx.id]?.total ?? Math.round(tx.lines.reduce((a, l) => a + l.qty * l.price, 0));
      const notes: string[] = [t('receipt.paidBy', { pay: payName(b, t, tx.pay) })];
      if (
        tx.type === 'sale' &&
        tx.pay === 'cash' &&
        extra.tendered != null &&
        extra.tendered >= total
      ) {
        notes.push(
          t('receipt.tendered', { amount: c2(extra.tendered) }),
          t('receipt.change', { amount: c2(extra.tendered - total) }),
        );
      }
      if (tx.type === 'sale' && tx.cu) notes.push(t('receipt.cu', { no: tx.cu }));
      if (s.tax === 'vat') notes.push(t('receipt.vatIncluded'));
      return {
        ...base,
        title:
          tx.type === 'sale'
            ? tx.inv
              ? t('receipt.invoice')
              : t('receipt.sale')
            : t('receipt.creditNote'),
        customer:
          tx.customer && tx.customer !== 'Walk-in'
            ? t('receipt.customer', { who: tx.customer })
            : undefined,
        lines: tx.lines.map((l) => ({
          name: itemOf(b, l.item)?.name ?? l.item,
          qty: qf(l.qty),
          price: c2(l.price),
          amount: c2(Math.round(l.qty * l.price)),
        })),
        totals: [[t('receipt.total'), c2(total)]],
        notes,
      };
    }
    const amount = 'amount' in tx ? tx.amount : 0;
    return {
      ...base,
      title: t('receipt.payment'),
      customer: tx.type === 'receipt' ? t('receipt.from', { who: tx.customer }) : undefined,
      lines: [],
      totals: [[t('receipt.received'), c2(amount)]],
      notes: 'pay' in tx ? [t('receipt.paidBy', { pay: payName(b, t, tx.pay) })] : [],
    };
  };
}

/** Print options for a receipt: browser print at 58 or 80 mm, or a Bluetooth thermal printer. */
export function ReceiptPanel({ data, onClose }: { data: ReceiptData; onClose: () => void }) {
  const t = useB();
  const toast = useToast();
  const [width, setWidth] = useState<PaperWidth>(() =>
    typeof localStorage !== 'undefined' && localStorage.getItem('duka-paper') === '80' ? 80 : 58,
  );
  const [printing, setPrinting] = useState(false);
  const lines = receiptText(data, width);
  const pick = (w: PaperWidth) => {
    setWidth(w);
    localStorage.setItem('duka-paper', String(w));
  };
  return (
    <Box
      title={t('receipt.title', { no: data.no })}
      right={
        <Btn size="sm" onClick={onClose}>
          {t('close')}
        </Btn>
      }
    >
      <Seg
        name="paper"
        label={t('receipt.paper')}
        value={String(width) as '58' | '80'}
        options={[
          ['58', '58 mm'],
          ['80', '80 mm'],
        ]}
        onChange={(v) => pick(Number(v) as PaperWidth)}
      />
      <pre
        data-testid="receipt-preview"
        className="overflow-x-auto rounded-lg border border-line bg-white p-2 font-mono text-[11px] leading-tight text-black"
      >
        {lines.join('\n')}
      </pre>
      <div className="flex flex-wrap gap-2">
        <Btn kind="primary" onClick={() => window.print()}>
          {t('receipt.print')}
        </Btn>
        {bluetoothSupported() ? (
          <Btn
            disabled={printing}
            onClick={async () => {
              setPrinting(true);
              try {
                await printBluetooth(escposBytes(data, width));
                toast(t('receipt.sent'));
              } catch {
                toast(t('receipt.btFailed'));
              } finally {
                setPrinting(false);
              }
            }}
          >
            {t('receipt.bluetooth')}
          </Btn>
        ) : null}
      </div>
      {typeof document !== 'undefined'
        ? createPortal(
            <div id="print-area" data-width={width} aria-hidden>
              <pre>{lines.join('\n')}</pre>
            </div>,
            document.body,
          )
        : null}
    </Box>
  );
}
