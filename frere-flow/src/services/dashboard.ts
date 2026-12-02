import type { AppState, ID } from "@/types";
import { translate } from "@/lib/i18n";
import { effectiveCreditCode, isMarketCredit, packBalance, stockOf } from "./ops";

export type DashboardTeamScope = (teamId: ID) => boolean;

export function buildDashboardData(
  state: AppState,
  teamFilter: ID | "all",
  inScope: DashboardTeamScope,
  today = new Date().toISOString(),
) {
  const month = today.slice(0, 7);
  const cancelled = "ss_cancelled";
  const sales = state.sales.filter(
    (sale) => inScope(sale.teamId) && sale.saleStatusId !== cancelled,
  );
  const credits = state.credits.filter((credit) => inScope(credit.teamId));
  const openCredits = credits.filter((credit) =>
    ["ACTIVE", "PARTIAL", "OVERDUE"].includes(effectiveCreditCode(state, credit, today)),
  );
  const overdue = credits.filter(
    (credit) => effectiveCreditCode(state, credit, today) === "OVERDUE",
  );
  const cash = state.cash.filter((entry) => inScope(entry.teamId));
  const cashBal = cash.reduce(
    (total, entry) => total + (entry.type === "ENCAISSEMENT" ? entry.amount : -entry.amount),
    0,
  );
  const received = [...state.payments, ...state.creditPayments].filter((payment) =>
    inScope(payment.teamId),
  );
  const cutoff = new Date(Date.now() - 90 * 864e5).toISOString();
  const activeClients = new Set(
    sales.filter((sale) => sale.saleDate >= cutoff).map((sale) => sale.clientId),
  );
  const scopeTeamId = teamFilter === "all" ? undefined : teamFilter;
  const pack = state.packagingTypes.reduce(
    (total, type) => total + packBalance(state, { typeId: type.id, teamId: scopeTeamId }).remaining,
    0,
  );

  const monthly: Record<
    string,
    { mois: string; ventes: number; paiements: number; credits: number }
  > = {};
  for (let i = 5; i >= 0; i--) {
    const date = new Date(today);
    date.setMonth(date.getMonth() - i);
    const key = date.toISOString().slice(0, 7);
    monthly[key] = {
      mois: translate(
        [
          "جانفي",
          "فيفري",
          "مارس",
          "أفريل",
          "ماي",
          "جوان",
          "جويلية",
          "أوت",
          "سبتمبر",
          "أكتوبر",
          "نوفمبر",
          "ديسمبر",
        ][date.getMonth()]!,
      ),
      ventes: 0,
      paiements: 0,
      credits: 0,
    };
  }
  sales.forEach((sale) => {
    const item = monthly[sale.saleDate.slice(0, 7)];
    if (item) item.ventes += sale.totalAmount;
  });
  received.forEach((payment) => {
    const item = monthly[payment.paymentDate.slice(0, 7)];
    if (item) item.paiements += payment.amount;
  });
  // ventes par frigo et par mois (comparaison Frigo Fawzi / Frigo Houssem)
  const parFrigo: Record<string, Record<string, number | string>> = {};
  for (const [key, m] of Object.entries(monthly))
    parFrigo[key] = {
      mois: m.mois,
      ...Object.fromEntries(state.frigos.map((f) => [f.id, 0])),
    };
  sales.forEach((sale) => {
    const item = parFrigo[sale.saleDate.slice(0, 7)];
    if (item && sale.frigoId in item)
      item[sale.frigoId] =
        Math.round(((item[sale.frigoId] as number) + sale.totalAmount) * 1000) / 1000;
  });
  const ventesFrigo = state.frigos.map((f) => ({
    id: f.id,
    name: translate(f.name),
    total:
      Math.round(
        sales.filter((x) => x.frigoId === f.id).reduce((a, x) => a + x.totalAmount, 0) * 1000,
      ) / 1000,
  }));
  credits.forEach((credit) => {
    const item = monthly[credit.createdAt.slice(0, 7)];
    if (item) item.credits += credit.totalAmount;
  });

  const byTeam = state.teams.map((team) => ({
    name: translate(team.name),
    value: Math.round(
      state.sales
        .filter((sale) => sale.teamId === team.id && sale.saleStatusId !== cancelled)
        .reduce((total, sale) => total + sale.totalAmount, 0),
    ),
  }));
  const stockByFrigo = state.frigos.map((frigo) => ({
    name: translate(frigo.name),
    ...Object.fromEntries(
      state.products
        .slice(0, 5)
        // clé = identifiant du produit (le nom affiché est traduit dans le graphique)
        .map((product) => [product.id, stockOf(state, product.id, frigo.id)]),
    ),
  }));
  const packDist = state.packagingTypes
    .filter((type) => !type.clientOwned)
    .map((type) => ({
      name: translate(type.name),
      hex: type.hex,
      value: packBalance(state, { typeId: type.id, teamId: scopeTeamId }).remaining,
    }));
  const topMap = new Map<string, number>();
  sales.forEach((sale) =>
    topMap.set(sale.clientId, (topMap.get(sale.clientId) ?? 0) + sale.totalAmount),
  );
  const top = [...topMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const low = state.products
    .flatMap((product) =>
      state.frigos.map((frigo) => ({
        p: product,
        f: frigo,
        q: stockOf(state, product.id, frigo.id),
      })),
    )
    .filter((item) => item.q < item.p.alertThreshold);
  const packAlerts = state.clients
    .map((client) => ({
      c: client,
      r: packBalance(state, { clientId: client.id, teamId: scopeTeamId }).remaining,
    }))
    .filter((item) => item.r >= state.settings.packagingAlert);
  // rupture de stock : quantité totale (tous frigos) à 0 ou en dessous
  const ruptures = state.products
    .filter((product) => product.active)
    .map((product) => ({
      p: product,
      q: state.frigos.reduce((a, f) => a + stockOf(state, product.id, f.id), 0),
    }))
    .filter((item) => item.q <= 0);
  // client avec une vente récente (7 jours) à crédit et un crédit total au-dessus du seuil
  const seuilCredit = state.settings.creditAlert ?? 1000;
  const depuis = new Date(new Date(today).getTime() - 7 * 864e5).toISOString();
  const creditAlerts = [
    ...new Set(
      sales
        .filter((sale) => sale.saleDate >= depuis && sale.remainingAmount > 0)
        .map((sale) => sale.clientId),
    ),
  ]
    .map((clientId) => ({
      clientId,
      total: openCredits
        .filter((credit) => credit.clientId === clientId)
        .reduce((a, credit) => a + credit.remainingAmount, 0),
    }))
    .filter((item) => item.total >= seuilCredit)
    .sort((a, b) => b.total - a.total);

  // montants détaillés (tous calculés à partir des opérations enregistrées)
  const day = today.slice(0, 10);
  const year = today.slice(0, 4);
  const r3 = (n: number) => Math.round(n * 1000) / 1000;
  const somme = <T>(rows: T[], f: (x: T) => number) => r3(rows.reduce((a, x) => a + f(x), 0));
  const recuDu = (prefix: string) => received.filter((p) => p.paymentDate.startsWith(prefix));
  const montants = {
    nbVentesMois: sales.filter((x) => x.saleDate.startsWith(month)).length,
    nbClients: state.clients.filter((c) => c.active).length,
    ventesJour: somme(
      sales.filter((x) => x.saleDate.startsWith(day)),
      (x) => x.totalAmount,
    ),
    encaisseJour: somme(recuDu(day), (p) => p.amount),
    ventesAnnee: somme(
      sales.filter((x) => x.saleDate.startsWith(year)),
      (x) => x.totalAmount,
    ),
    encaisseAnnee: somme(recuDu(year), (p) => p.amount),
    especesMois: somme(
      recuDu(month).filter((p) => p.paymentMethod === "ESPECES"),
      (p) => p.amount,
    ),
    chequesMois: somme(
      recuDu(month).filter((p) => p.paymentMethod === "CHEQUE"),
      (p) => p.amount,
    ),
    creditsMois: somme(
      credits.filter((c) => c.createdAt.startsWith(month)),
      (c) => c.totalAmount,
    ),
    entreesCaisseMois: somme(
      cash.filter((e) => e.type === "ENCAISSEMENT" && e.date.startsWith(month)),
      (e) => e.amount,
    ),
    sortiesCaisseMois: somme(
      cash.filter((e) => e.type === "DECAISSEMENT" && e.date.startsWith(month)),
      (e) => e.amount,
    ),
    retard: somme(overdue, (c) => c.remainingAmount),
    dettesMarches: somme(
      openCredits.filter((c) => isMarketCredit(state, c)),
      (c) => c.remainingAmount,
    ),
    dettesClients: somme(
      openCredits.filter((c) => !isMarketCredit(state, c)),
      (c) => c.remainingAmount,
    ),
  };

  return {
    ventesParFrigo: Object.values(parFrigo),
    ventesFrigo,
    montants,
    sales,
    openCredits,
    overdue,
    cashBal,
    activeClients: activeClients.size,
    pack,
    monthSales: sales
      .filter((sale) => sale.saleDate.startsWith(month))
      .reduce((total, sale) => total + sale.totalAmount, 0),
    monthPaid: received
      .filter((payment) => payment.paymentDate.startsWith(month))
      .reduce((total, payment) => total + payment.amount, 0),
    creditTotal: openCredits.reduce((total, credit) => total + credit.remainingAmount, 0),
    monthly: Object.values(monthly),
    byTeam,
    stockByFrigo,
    packDist,
    top,
    low,
    packAlerts,
    ruptures,
    creditAlerts,
    seuilCredit,
    pending: sales.filter((sale) => sale.saleStatusId === "ss_pending"),
  };
}
