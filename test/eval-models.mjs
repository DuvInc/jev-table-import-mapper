// Compare decision models on the nine demo files, against a mapping a human
// wrote down. Paid and networked, so it is not a test: `npm test` never runs it
// (its name does not end in .test.mjs), and CI never sees a key.
//
//   OPENROUTER_API_KEY=... node test/eval-models.mjs                       # typesafe/jev-1.14 and typesafe/jev-1.16
//   OPENROUTER_API_KEY=... node test/eval-models.mjs typesafe/jev-1.16     # one model
//
// About 0.006 $ per model. Exits 1 when a model maps a column wrong, maps a
// column that the file does not have, or misses one that it does.

import { readFileSync } from 'node:fs';
import { mapColumns, readCSV } from '../lib/index.mjs';
import { SCHEMAS } from '../demo/schemas.mjs';

// destination -> source column, or null when the file has nothing for it. An
// array lists every answer a careful human would accept.
const TRUTH = {
  'crm-hubspot-export.csv': {
    first_name: 'First Name', last_name: 'Last Name', email: 'Email', phone: 'Phone Number', company: 'Company Name',
    job_title: 'Job Title', city: 'City', country: 'Country', lifecycle_stage: 'Lifecycle Stage', owner: 'Contact Owner',
  },
  // One full-name column: neither first_name nor last_name may take it.
  'crm-eventbrite.csv': {
    first_name: null, last_name: null, email: 'Email Address', phone: null, company: 'Organisation',
    job_title: 'Role', city: null, country: 'Attendee Country', lifecycle_stage: null, owner: null,
  },
  // mail_pro, never mail_perso.
  'crm-french-crm.csv': {
    first_name: 'prenom', last_name: 'nom', email: 'mail_pro', phone: 'tel_mobile', company: 'societe',
    job_title: 'poste', city: 'ville', country: 'pays', lifecycle_stage: 'statut', owner: null,
  },
  'orders-shopify.csv': {
    order_ref: 'Name', ordered_at: 'Created at', customer_email: 'Email', sku: 'Lineitem sku', product_name: 'Lineitem name',
    quantity: 'Lineitem quantity', unit_price: 'Lineitem price', currency: 'Currency', status: 'Fulfillment Status', ship_country: 'Shipping Country',
  },
  'orders-minimal.csv': {
    order_ref: 'ref', ordered_at: 'date', customer_email: null, sku: null, product_name: 'item',
    quantity: 'qty', unit_price: 'price', currency: null, status: null, ship_country: null,
  },
  // unit_amount, never total_amount.
  'orders-warehouse-export.csv': {
    order_ref: 'transaction_ref', ordered_at: 'placed_at', customer_email: 'buyer_email', sku: 'article_code', product_name: 'article_label',
    quantity: 'units', unit_price: 'unit_amount', currency: 'iso_currency', status: 'dispatch_state', ship_country: 'ship_to_country',
  },
  'hr-bamboo.csv': {
    employee_id: 'Employee #', full_name: 'Full Name', work_email: 'Work Email', department: 'Department', manager_email: 'Reports To',
    hire_date: 'Hire Date', employment_type: 'Employment Status', annual_salary: null, location: 'Location', active: null,
  },
  'hr-payroll.csv': {
    employee_id: 'id', full_name: 'name', work_email: 'email', department: 'dept', manager_email: 'manager',
    hire_date: 'start', employment_type: 'type', annual_salary: 'annual_salary', location: 'office', active: 'active',
  },
  // company_email, never personal_email.
  'hr-identity-provider.csv': {
    employee_id: 'person_id', full_name: 'display_name', work_email: 'company_email', department: 'team', manager_email: 'lead_email',
    hire_date: 'joined', employment_type: 'contract', annual_salary: 'comp_annual_eur', location: 'site', active: ['account_state', null],
  },
};

if (!process.env.OPENROUTER_API_KEY) {
  console.error('Set OPENROUTER_API_KEY. See .env.example.');
  process.exit(2);
}
const models = process.argv.slice(2).length ? process.argv.slice(2) : ['typesafe/jev-1.14', 'typesafe/jev-1.16'];
const files = Object.values(SCHEMAS).flatMap((schema) => schema.samples.map((file) => ({ schema, file })));
const decisions = {};
let failed = false;

for (const model of models) {
  let cost = 0;
  let right = 0;
  let total = 0;
  const errors = [];
  let highestWrong = 0;
  let lowestRight = 1;
  decisions[model] = {};
  for (const { schema, file } of files) {
    const columns = readCSV(readFileSync(new URL(`../demo/samples/${file}`, import.meta.url), 'utf8'));
    const result = await mapColumns({ schema, columns, filename: file, model });
    cost += result.stats.cost;
    for (const [destination, expected] of Object.entries(TRUTH[file])) {
      const got = result.mapping[destination]?.source ?? null;
      // The margin the threshold sits in: the best wrong pair and the worst right one. A
      // destination with several accepted answers is left out, as the README says.
      if (!Array.isArray(expected)) {
        for (const [source, row] of Object.entries(result.matrix)) {
          const p = row?.[destination];
          if (typeof p !== 'number') continue;
          if (source === expected) lowestRight = Math.min(lowestRight, p);
          else highestWrong = Math.max(highestWrong, p);
        }
      }
      decisions[model][`${file}:${destination}`] = got;
      total++;
      const ok = Array.isArray(expected) ? expected.includes(got) : got === expected;
      const want = (Array.isArray(expected) ? expected : [expected]).map((e) => e ?? 'nothing').join(' or ');
      // On a miss, the probability the expected pair got: how far from the threshold it fell.
      const pExpected = Array.isArray(expected) || expected === null ? null : (result.mapping[destination]?.source === expected ? 1 : result.matrix[expected]?.[destination]);
      if (ok) right++;
      else errors.push(`${file} ${destination}: ${got ?? 'nothing'} (p ${result.mapping[destination]?.p?.toFixed(2) ?? '-'}), expected ${want}${typeof pExpected === 'number' ? ` (p ${pExpected.toFixed(2)})` : ''}`);
    }
  }
  console.log(`\n${model}: ${right}/${total} right, highest wrong pair ${highestWrong.toFixed(2)}, lowest right pair ${lowestRight.toFixed(2)}, ${cost.toFixed(5)} $`);
  for (const e of errors) console.log(`  MISS ${e}`);
  if (errors.length) failed = true;
}

if (models.length === 2) {
  const [a, b] = models;
  const diff = Object.keys(decisions[a]).filter((k) => decisions[a][k] !== decisions[b][k]);
  console.log(`\n${a} vs ${b}: ${diff.length} decision(s) differ at the threshold`);
  for (const k of diff) console.log(`  ${k}: ${decisions[a][k] ?? 'nothing'} vs ${decisions[b][k] ?? 'nothing'}`);
}
process.exit(failed ? 1 : 0);
