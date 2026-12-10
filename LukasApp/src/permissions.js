'use strict';
// Alla behörigheter som finns i POSTLY. VD (företagets ägare) har alltid alla.
// Grundläggande saker (se teamet, kalendern, uppgifter, ändra status på sina egna
// uppgifter) har alla aktiva medlemmar utan särskild behörighet.

const LIST = [
  { key: 'economy.view', group: 'Ekonomi', label: 'Se ekonomin' },
  { key: 'economy.edit', group: 'Ekonomi', label: 'Registrera och ta bort transaktioner' },
  { key: 'products.view', group: 'Produkter', label: 'Se produkter och lager' },
  { key: 'products.edit', group: 'Produkter', label: 'Lägga till och ändra produkter, uppdatera lagersaldo' },
  { key: 'products.delete', group: 'Produkter', label: 'Ta bort produkter' },
  { key: 'sales.register', group: 'Produkter', label: 'Registrera försäljning' },
  { key: 'calendar.edit', group: 'Kalender', label: 'Skapa och ändra möten och aktiviteter' },
  { key: 'tasks.manage', group: 'Uppgifter', label: 'Skapa, tilldela och ta bort uppgifter' },
  { key: 'members.manage', group: 'Team', label: 'Godkänna, neka och ta bort medlemmar' },
  { key: 'roles.assign', group: 'Team', label: 'Tilldela roller till medlemmar' },
  { key: 'roles.edit', group: 'Team', label: 'Skapa, ändra och ta bort roller' },
  { key: 'permissions.manage', group: 'Team', label: 'Ändra individuella behörigheter' },
  { key: 'documents.manage', group: 'Dokument', label: 'Skapa mappar och ta bort andras dokument' },
  { key: 'log.view', group: 'Företag', label: 'Se aktivitetsloggen' },
  { key: 'company.settings', group: 'Företag', label: 'Ändra företagsnamn och inbjudningskod' },
];

const KEYS = LIST.map((p) => p.key);

// Det här får alla aktiva medlemmar, oavsett roll. VD kan neka det för en enskild person.
const BASE_PERMS = ['economy.view', 'products.view', 'sales.register'];

const DEFAULT_ROLES = [
  {
    name: 'Vice VD',
    description: 'Företagsledning. Har samma behörigheter som VD, men kan inte överlåta VD-rollen.',
    permissions: 'ALL',
  },
  {
    name: 'Ekonomiansvarig',
    description: 'Ansvarar för kassan, inkomster, utgifter och ekonomiska sammanställningar.',
    permissions: ['economy.view', 'economy.edit', 'products.view', 'log.view'],
  },
  {
    name: 'Produktansvarig',
    description: 'Ansvarar för produkter, lager, inleveranser och försäljning.',
    permissions: ['products.view', 'products.edit', 'products.delete', 'sales.register'],
  },
  {
    name: 'Marknadsföringsansvarig',
    description: 'Planerar kampanjer, publiceringsdatum och marknadsföringsuppgifter.',
    permissions: ['products.view', 'tasks.manage', 'calendar.edit'],
  },
  {
    name: 'Personal- och mötesansvarig',
    description: 'Planerar möten, skickar inbjudningar och för mötesanteckningar.',
    permissions: ['calendar.edit', 'tasks.manage', 'documents.manage'],
  },
  {
    name: 'Medarbetare',
    description: 'Ser gemensam information och sina tilldelade uppgifter.',
    permissions: ['products.view'],
  },
];

const ECONOMY_CATEGORIES = {
  income: ['Försäljning', 'Insatskapital', 'Bidrag och sponsring', 'Ingående saldo', 'Övrigt'],
  expense: ['Material', 'Inköp av produkter', 'Marknadsföring', 'Avgifter', 'Frakt', 'Övrigt'],
};
// Räknas inte som intäkt i resultatet (vinst/förlust), bara i kassan.
const NON_REVENUE = ['Insatskapital', 'Ingående saldo'];

const DEPARTMENTS = ['Ledning', 'Ekonomi', 'Produkt', 'Marknadsföring', 'Personal', 'Övrigt'];
const PAYMENT_METHODS = ['Swish', 'Kontant', 'Kort', 'Faktura', 'Annat'];
const STOCK_REASONS = ['Inleverans', 'Inventering', 'Svinn', 'Övrigt'];

for (const r of DEFAULT_ROLES) if (r.permissions === 'ALL') r.permissions = [...KEYS];

module.exports = {
  BASE_PERMS, LIST, KEYS, DEFAULT_ROLES, ECONOMY_CATEGORIES, NON_REVENUE,
  DEPARTMENTS, PAYMENT_METHODS, STOCK_REASONS,
};
