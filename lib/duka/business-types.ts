/* Business types chosen at setup. Each one only decides which modules show by default;
   the owner can still turn any module on or off in Settings, and nothing is deleted. */
export const ALL_MODULES = [
  'home',
  'pos',
  'sales',
  'deni',
  'stock',
  'purchases',
  'contacts',
  'money',
  'accounting',
  'analytics',
  'controls',
  'employees',
  'payroll',
  'manufacturing',
  'notes',
] as const

export type BusinessType = { id: string; name: string; sw: string; blurb: string; modules: string[] }
const core = ['home', 'pos', 'sales', 'deni', 'stock', 'contacts', 'money', 'notes']
export const BUSINESS_TYPES: BusinessType[] = [
  { id: 'duka', name: 'Small duka', sw: 'Duka dogo', blurb: 'Quick sales, M-Pesa and customer debts', modules: core },
  {
    id: 'supermarket',
    name: 'Supermarket / minimart',
    sw: 'Supamaketi',
    blurb: 'Barcode scanning, several tills, cash shifts',
    modules: [...core, 'purchases', 'accounting', 'analytics', 'controls', 'employees', 'payroll'],
  },
  {
    id: 'wholesale',
    name: 'Wholesale / distributor',
    sw: 'Jumla',
    blurb: 'Cartons and pieces, invoices on credit, vans',
    modules: [...core, 'purchases', 'accounting', 'analytics', 'controls', 'employees', 'payroll'],
  },
  {
    id: 'hardware',
    name: 'Hardware',
    sw: 'Hardware',
    blurb: 'Quotations, invoices on credit, bulk units',
    modules: [...core, 'purchases', 'accounting', 'analytics', 'controls'],
  },
  {
    id: 'pharmacy',
    name: 'Pharmacy / agrovet',
    sw: 'Duka la dawa',
    blurb: 'Batch numbers and expiry dates',
    modules: [...core, 'purchases', 'accounting', 'analytics', 'controls', 'employees'],
  },
  {
    id: 'restaurant',
    name: 'Restaurant / café',
    sw: 'Hoteli / mgahawa',
    blurb: 'Recipes for dishes, ingredients as stock',
    modules: [...core, 'purchases', 'manufacturing', 'analytics', 'controls', 'employees', 'payroll'],
  },
  {
    id: 'electronics',
    name: 'Electronics / phones',
    sw: 'Elektroniki',
    blurb: 'Lipa Pole Pole instalments, invoices',
    modules: [...core, 'purchases', 'accounting', 'analytics', 'controls'],
  },
  {
    id: 'service',
    name: 'Service business',
    sw: 'Huduma',
    blurb: 'Invoices, recurring invoices, expenses',
    modules: ['home', 'sales', 'deni', 'contacts', 'money', 'accounting', 'notes', 'employees', 'payroll'],
  },
  {
    id: 'manufacturing',
    name: 'Manufacturing / bakery',
    sw: 'Uzalishaji',
    blurb: 'Raw materials, recipes, production cost',
    modules: [...core, 'purchases', 'manufacturing', 'accounting', 'analytics', 'controls', 'employees', 'payroll'],
  },
  { id: 'all', name: 'Show everything', sw: 'Onyesha kila kitu', blurb: 'All modules switched on', modules: [...ALL_MODULES] },
]

/** Settings.modules map for a type: modules not in the list are hidden. */
export function modulesFor(typeId: string): Record<string, boolean> {
  const t = BUSINESS_TYPES.find((x) => x.id === typeId) || BUSINESS_TYPES[BUSINESS_TYPES.length - 1]
  return Object.fromEntries(ALL_MODULES.map((m) => [m, t.modules.includes(m)]))
}
