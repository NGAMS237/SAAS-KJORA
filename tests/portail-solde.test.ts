import assert from "node:assert/strict";
import { test } from "node:test";
import { summarizePortalBalance, todayInDouala } from "../src/tenant-portal/balance.ts";
import type { PortalDue } from "../src/tenant-portal/model.ts";

const due = (over: Partial<PortalDue>): PortalDue => ({
  dueId: "d", kind: "periodic", reference: "R", periodStart: "2026-11-01", periodEnd: "2026-11-30", dueDate: "2026-11-05",
  rentXaf: 0, chargesXaf: 0, depositXaf: 0, totalXaf: 30000, creditAppliedXaf: 0, paymentsReceivedXaf: 0, remainingXaf: 30000, status: "overdue", ...over,
});

test("solde dû : toutes les échéances arrivées à date, pas seulement la prochaine", () => {
  const b = summarizePortalBalance([
    due({ dueId: "dec", periodStart: "2026-12-01", dueDate: "2026-12-05", remainingXaf: 30000, status: "upcoming" }),
    due({ dueId: "nov", dueDate: "2026-11-05", remainingXaf: 20000, paymentsReceivedXaf: 10000 }),
    due({ dueId: "oct", periodStart: "2026-10-01", dueDate: "2026-10-05", remainingXaf: 30000 }),
    due({ dueId: "sep", periodStart: "2026-09-01", dueDate: "2026-09-05", remainingXaf: 0, paymentsReceivedXaf: 30000 }),
  ], "2026-11-30");
  assert.equal(b.dueNowXaf, 50000);
  assert.equal(b.upcomingXaf, 30000);
  assert.equal(b.upcomingDate, "2026-12-05");
  assert.equal(b.overdueCount, 2);
  assert.deepEqual(b.open.map((item) => item.dueId), ["oct", "nov", "dec"]);
});

test("à jour : rien de dû aujourd'hui", () => {
  const b = summarizePortalBalance([due({ remainingXaf: 0 }), due({ dueId: "dec", dueDate: "2026-12-05", remainingXaf: 22000 })], "2026-11-30");
  assert.equal(b.dueNowXaf, 0);
  assert.equal(b.upcomingXaf, 22000);
  assert.equal(b.overdueCount, 0);
});

test("date du jour au Cameroun", () => {
  assert.equal(todayInDouala(new Date("2026-11-30T23:30:00Z")), "2026-12-01");
  assert.equal(todayInDouala(new Date("2026-11-30T12:00:00Z")), "2026-11-30");
});
