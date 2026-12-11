# Tests to port (they need sample data)

These came from the earlier project this system was copied from, where they ran against that shop's own records (existing customers, items,
sales, a legacy staff profile, the Manager and Cashier roles). A brand-new database has none of those, so they stop at
the first "pick an existing record" step. They are kept so they can be adapted once this project has its own sample data
(a small fixture script that adds a few customers, items, sales and roles inside a scratch database).

| File | What it proves | Why it cannot run on an empty database yet |
|---|---|---|
| test-rls.js | access rules for every role (the security suite) | needs the Manager/Cashier roles and some records |
| test-audit.js | the audit trail | needs an item and legacy history |
| test-phase6.js | CSV import and SMS | needs an existing customer |
| test-speed.js | one-trip functions equal the separate queries | needs a sale |
| test-calc-parity.mjs | browser totals equal database totals | needs an item |
| test-backup.mjs | backup button and restore, end to end | needs sales to compare |
| test-busy-shop.mjs, perf.mjs | many people at once, speed | need data; test-busy-shop leaves test sales behind |

They still run from this folder once the import paths are fixed (`../lib.js`).
Passing on an empty database today: `node test-money.js --target=local` (118 checks) and `node test-staff.js --target=local` (41 checks).
