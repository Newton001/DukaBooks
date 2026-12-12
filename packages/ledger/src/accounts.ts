import type { AccountCode, AccountType, Book, CustomAccount, ExpenseCat } from './types';

/** Built-in chart of accounts, as in the prototype. Names are plain English on purpose. */
export const BASE_ACCOUNTS: Readonly<Record<AccountCode, string>> = Object.freeze({
  '1000': 'Cash',
  '1010': 'M-Pesa',
  '1020': 'Bank',
  '1150': 'Salesman shortages (owed by staff)',
  '1350': 'Withholding tax credit (held by customers)',
  '1100': 'Debtors (customers owe us)',
  '1200': 'Inventory',
  '2000': 'Creditors (we owe suppliers)',
  '3000': 'Owner’s capital',
  '3100': 'Owner’s drawings',
  '4000': 'Sales',
  '5000': 'Cost of goods sold',
  '5100': 'Stock losses',
  '6000': 'Rent',
  '6010': 'Wages',
  '6020': 'Electricity and water',
  '6030': 'Transport',
  '6040': 'Licences and KRA',
  '6050': 'Airtime and internet',
  '6090': 'Other expenses',
  '2110': 'PAYE payable',
  '2120': 'NSSF payable',
  '2130': 'SHIF payable',
  '2140': 'Housing Levy payable',
  '2150': 'Net salaries payable',
  '5300': 'Production labour and overhead applied',
  '6095': 'Cash over or short',
  '6100': 'Salaries and wages',
  '6110': 'Employer NSSF',
  '6120': 'Employer Housing Levy',
});

/** Expense categories: key -> [account, label]. Order matters for reports. */
export const EXPENSE_CATS: Readonly<Record<ExpenseCat, readonly [AccountCode, string]>> =
  Object.freeze({
    rent: ['6000', 'Rent'],
    wages: ['6010', 'Wages'],
    power: ['6020', 'Electricity and water'],
    transport: ['6030', 'Transport'],
    licence: ['6040', 'Licences and KRA'],
    airtime: ['6050', 'Airtime and internet'],
    other: ['6090', 'Other expenses'],
  });

export const PAYROLL_LIABILITIES: readonly AccountCode[] = ['2110', '2120', '2130', '2140', '2150'];

/** Fixed profit-and-loss expense accounts used by plNums in the prototype. */
export const FIXED_EXPENSE_ACCOUNTS: readonly AccountCode[] = [
  '5100',
  '5300',
  '6000',
  '6010',
  '6020',
  '6030',
  '6040',
  '6050',
  '6090',
  '6095',
  '6100',
  '6110',
  '6120',
];

export const ACCOUNT_TYPES: readonly (readonly [AccountType, string])[] = [
  ['ca', 'Current asset (balance sheet)'],
  ['fa', 'Fixed asset (balance sheet)'],
  ['cl', 'Current liability (balance sheet)'],
  ['ll', 'Long-term liability (balance sheet)'],
  ['eq', 'Equity (balance sheet)'],
  ['inc', 'Other income (profit and loss)'],
  ['cos', 'Cost of sales (profit and loss)'],
  ['exp', 'Expense (profit and loss)'],
];

/** The resolved chart for one book: built-in accounts plus payment accounts and custom accounts. */
export interface Chart {
  name: Record<AccountCode, string>;
  /** pay method -> cash account code */
  payAcc: Record<string, AccountCode>;
  /** pay method -> label */
  payLabel: Record<string, string>;
  /** payment account ids added by the user, in order */
  extraPay: string[];
  ofType(type: AccountType): CustomAccount[];
  /** codes counted as cash in the cash flow statement */
  cashCodes(): AccountCode[];
}

export function buildChart(book: Pick<Book, 'coa' | 'payaccs'>): Chart {
  const name: Record<AccountCode, string> = { ...BASE_ACCOUNTS };
  const payAcc: Record<string, AccountCode> = { cash: '1000', mpesa: '1010', bank: '1020' };
  const payLabel: Record<string, string> = {
    cash: 'Cash',
    mpesa: 'M-Pesa',
    bank: 'Bank',
    credit: 'Credit',
  };
  const extraPay: string[] = [];
  for (const p of book.payaccs) {
    payAcc[p.id] = p.code;
    payLabel[p.id] = p.name;
    name[p.code] = p.name;
    extraPay.push(p.id);
  }
  for (const a of book.coa) name[a.code] = a.name;
  return {
    name,
    payAcc,
    payLabel,
    extraPay,
    ofType: (type) => book.coa.filter((a) => a.type === type),
    cashCodes: () => ['1000', '1010', '1020', ...book.payaccs.map((p) => p.code)],
  };
}

/** Pay options in display order: cash, M-Pesa, bank, added accounts. */
export function payOptions(book: Pick<Book, 'payaccs'>): [string, string][] {
  return [
    ['cash', 'Cash'],
    ['mpesa', 'M-Pesa'],
    ['bank', 'Bank'],
    ...book.payaccs.map((p): [string, string] => [p.id, p.name]),
  ];
}
