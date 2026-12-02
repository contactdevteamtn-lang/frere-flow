// Business services: pure functions (state, input) => new state.
// When a real API exists, each function maps to one endpoint.
import type {
  AppState,
  Credit,
  ID,
  InvoiceStatus,
  PaymentMethod,
  Product,
  StockMovementType,
} from "@/types";

export class BusinessError extends Error {}

export const nextId = (s: AppState, p: string) => `${p}_${(++s.seq).toString(36)}`;

/** Référence automatique suivante : PREFIXE-AAAA-0001 (la plus grande existante + 1, jamais en double) */
export function prochaineReference(existantes: string[], prefixe: string, date: string) {
  const debut = `${prefixe}-${date.slice(0, 4)}-`;
  const n = existantes
    .filter((r) => r?.startsWith(debut))
    .map((r) => Number(r.slice(debut.length)))
    .filter(Number.isFinite);
  return `${debut}${String(Math.max(0, ...n) + 1).padStart(4, "0")}`;
}
const round = (n: number) => Math.round(n * 1000) / 1000;

export const saleStatusId = (s: AppState, code: string) =>
  s.saleStatuses.find((x) => x.code === code)!.id;
export const creditStatusId = (s: AppState, code: string) =>
  s.creditStatuses.find((x) => x.code === code)!.id;

function audit(
  s: AppState,
  userId: ID,
  action: string,
  entity: string,
  entityId: ID | undefined,
  details: string,
  date: string,
) {
  s.auditLogs.unshift({ id: nextId(s, "log"), userId, action, entity, entityId, details, date });
}

// ---------- Selectors ----------
export function stockOf(s: AppState, productId: ID, frigoId: ID) {
  let q = 0;
  for (const m of s.stockMovements) {
    if (m.productId !== productId) continue;
    if (m.movementType === "ENTREE" && m.frigoId === frigoId) q += m.quantity;
    if (m.movementType === "SORTIE" && m.frigoId === frigoId) q -= m.quantity;
    if (m.movementType === "AJUSTEMENT" && m.frigoId === frigoId) q += m.quantity;
    if (m.movementType === "TRANSFERT") {
      if (m.frigoId === frigoId) q -= m.quantity;
      if (m.toFrigoId === frigoId) q += m.quantity;
    }
  }
  return round(q);
}
export const stockTotal = (s: AppState, productId: ID) =>
  round(s.frigos.reduce((a, f) => a + stockOf(s, productId, f.id), 0));

/** Nos caisses (hors caisses appartenant aux clients) : sorties − retours = chez le client */
export function packBalance(s: AppState, f: { clientId?: ID; typeId?: ID; teamId?: ID }) {
  let given = 0,
    returned = 0;
  const own = clientBoxTypeIds(s);
  for (const m of s.packagingMovements) {
    if (own.has(m.packagingTypeId)) continue;
    if (f.clientId && m.clientId !== f.clientId) continue;
    if (f.typeId && m.packagingTypeId !== f.typeId) continue;
    if (f.teamId && m.teamId !== f.teamId) continue;
    if (m.type === "SORTIE") given += m.quantity;
    else returned += m.quantity;
  }
  return { given, returned, remaining: given - returned };
}

export const clientBoxTypeIds = (s: AppState) =>
  new Set(s.packagingTypes.filter((t) => t.clientOwned).map((t) => t.id));
export const isClientBoxType = (s: AppState, typeId: ID) =>
  !!s.packagingTypes.find((t) => t.id === typeId)?.clientOwned;

/** Caisses du client gardées chez nous : reçues − rendues = à lui rendre */
export function clientBoxBalance(s: AppState, f: { clientId?: ID; teamId?: ID }) {
  let received = 0,
    returned = 0;
  const own = clientBoxTypeIds(s);
  for (const m of s.packagingMovements) {
    if (!own.has(m.packagingTypeId)) continue;
    if (f.clientId && m.clientId !== f.clientId) continue;
    if (f.teamId && m.teamId !== f.teamId) continue;
    if (m.type === "RETOUR") received += m.quantity;
    else returned += m.quantity;
  }
  return { received, returned, owed: received - returned };
}

/** Client d'un marché : ses ventes et ses dettes restent dans la section Marchés */
export const isMarketClient = (s: AppState, clientId: ID) =>
  !!s.clients.find((c) => c.id === clientId)?.marketId;
export function isMarketCredit(s: AppState, c: Credit) {
  if (c.marketId || isMarketClient(s, c.clientId)) return true;
  return !!(c.saleId && s.sales.find((x) => x.id === c.saleId)?.marketTripId);
}
export const isMarketSale = (s: AppState, sale: { marketTripId?: ID; clientId: ID }) =>
  !!sale.marketTripId || isMarketClient(s, sale.clientId);

/** Compte « consultation seule » : tous ses rôles portent la permission « lecture » */
export function isReadOnly(s: AppState, user: { roleIds: ID[] } | null | undefined) {
  const roles = s.roles.filter((r) => user?.roleIds.includes(r.id));
  return roles.length > 0 && roles.every((r) => r.permissions.includes("lecture"));
}

export function effectiveCreditCode(s: AppState, c: Credit, today: string) {
  const code = s.creditStatuses.find((x) => x.id === c.creditStatusId)?.code ?? "ACTIVE";
  if ((code === "ACTIVE" || code === "PARTIAL") && c.dueDate < today.slice(0, 10)) return "OVERDUE";
  return code;
}

// ---------- Sales ----------
export interface SaleInput {
  clientId: ID;
  teamId: ID;
  frigoId: ID;
  /** frigoId par ligne : produit pris dans ce frigo (sinon le frigo de la vente) */
  items: { productId: ID; quantity: number; unitPrice: number; frigoId?: ID }[];
  paid: number;
  method: PaymentMethod;
  notes: string;
  dueDate?: string;
  packaging: { typeId: ID; quantity: number }[];
  marketTripId?: ID;
}

/**
 * Nouvelle vente. Les produits peuvent venir des deux frigos à la fois : la vente est alors séparée en
 * une vente — donc une facture — par frigo, chacune avec ses lignes, son total et son statut.
 * Le montant payé est réparti au prorata du total de chaque facture ; les caisses vont avec la première.
 */
/**
 * Équipe d'un frigo (chaque frigo a son équipe : Frigo Fawzi ↔ équipe Frigo Fawzi…) :
 * même nom (arabe ou français), sinon même rang dans la liste, sinon la première équipe active.
 */
export function equipeDuFrigo(s: AppState, frigoId: ID): ID {
  const frigo = s.frigos.find((x) => x.id === frigoId);
  const n = (v?: string) => (v ?? "").trim().toLowerCase();
  const meme = s.teams.find(
    (t) =>
      t.active &&
      frigo &&
      ((n(t.name) && n(t.name) === n(frigo.name)) ||
        (n(t.nameAlt) && n(t.nameAlt) === n(frigo.nameAlt))),
  );
  const rang = s.teams[s.frigos.findIndex((x) => x.id === frigoId)];
  return (meme ?? (rang?.active ? rang : undefined) ?? s.teams.find((t) => t.active))?.id ?? "";
}

export function createSale(prev: AppState, inp: SaleInput, userId: ID, date: string): AppState {
  const frigoDe = (i: SaleInput["items"][number]) => i.frigoId || inp.frigoId;
  // équipe non choisie (formulaire sans champ « équipe ») : celle du frigo de chaque facture
  const equipe = (frigoId: ID) => inp.teamId || equipeDuFrigo(prev, frigoId);
  const lignes = inp.items.filter((i) => i.productId && i.quantity > 0);
  const frigos = [...new Set(lignes.map(frigoDe))];
  if (inp.marketTripId || frigos.length <= 1)
    return creerVenteUnFrigo(
      prev,
      {
        ...inp,
        frigoId: frigos[0] ?? inp.frigoId,
        teamId: inp.marketTripId ? inp.teamId : equipe(frigos[0] ?? inp.frigoId),
      },
      userId,
      date,
    );
  const totaux = frigos.map((f) =>
    lignes.filter((i) => frigoDe(i) === f).reduce((a, i) => a + i.quantity * i.unitPrice, 0),
  );
  const total = totaux.reduce((a, t) => a + t, 0);
  const paye = Math.min(Math.max(inp.paid || 0, 0), total);
  let reste = round(paye);
  let s = prev;
  frigos.forEach((f, k) => {
    // dernière facture : le reste du paiement (aucun millime perdu par les arrondis)
    const part = k === frigos.length - 1 ? reste : round(total ? (paye * totaux[k]!) / total : 0);
    reste = round(reste - part);
    s = creerVenteUnFrigo(
      s,
      {
        ...inp,
        frigoId: f,
        teamId: equipe(f),
        items: lignes.filter((i) => frigoDe(i) === f),
        paid: part,
        packaging: k === 0 ? inp.packaging : [],
      },
      userId,
      date,
    );
  });
  return s;
}

function creerVenteUnFrigo(prev: AppState, inp: SaleInput, userId: ID, date: string): AppState {
  const s = structuredClone(prev);
  const items = inp.items.filter((i) => i.productId && i.quantity > 0);
  if (!inp.clientId || !inp.teamId || !inp.frigoId)
    throw new BusinessError("العميل وغرفة التبريد وغرفة التبريد مطلوبة");
  if (!items.length) throw new BusinessError("أضف منتجاً واحداً على الأقل");
  if (!inp.marketTripId && isMarketClient(s, inp.clientId))
    throw new BusinessError("هذا العميل تابع لسوق: سجّل البيع من قسم الأسواق");
  const need = new Map<ID, number>();
  items.forEach((i) => need.set(i.productId, (need.get(i.productId) ?? 0) + i.quantity));
  for (const [pid, q] of need) {
    if (inp.marketTripId) break;
    const av = stockOf(s, pid, inp.frigoId);
    if (av < q) {
      const p = s.products.find((x) => x.id === pid);
      throw new BusinessError(
        `مخزون غير كافٍ للمنتج ${p?.name} (${av} ${p?.unit} متوفرة في غرفة التبريد)`,
      );
    }
  }
  const total = round(items.reduce((a, i) => a + i.quantity * i.unitPrice, 0));
  const paid = round(Math.min(Math.max(inp.paid || 0, 0), total));
  const remaining = round(total - paid);
  const id = nextId(s, "sale");
  const number = prochaineReference(
    s.sales.map((x) => x.number),
    "FM",
    date,
  );
  const statusCode = remaining === 0 ? "PAID" : paid > 0 ? "PARTIAL" : "PENDING";
  s.sales.unshift({
    id,
    ...(inp.marketTripId ? { marketTripId: inp.marketTripId } : {}),
    number,
    clientId: inp.clientId,
    teamId: inp.teamId,
    frigoId: inp.frigoId,
    userId,
    saleStatusId: saleStatusId(s, statusCode),
    saleDate: date,
    totalAmount: total,
    paidAmount: paid,
    remainingAmount: remaining,
    paymentType: inp.method,
    notes: inp.notes,
  });
  for (const i of items) {
    s.saleItems.push({
      id: nextId(s, "si"),
      saleId: id,
      productId: i.productId,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      total: round(i.quantity * i.unitPrice),
    });
    if (!inp.marketTripId)
      s.stockMovements.unshift({
        id: nextId(s, "mv"),
        productId: i.productId,
        frigoId: inp.frigoId,
        quantity: i.quantity,
        movementType: "SORTIE",
        date,
        userId,
        reference: number,
        notes: "عملية بيع",
      });
  }
  if (paid > 0) {
    s.payments.unshift({
      id: nextId(s, "pay"),
      saleId: id,
      clientId: inp.clientId,
      teamId: inp.teamId,
      userId,
      amount: paid,
      paymentDate: date,
      paymentMethod: inp.method,
    });
    s.cash.unshift({
      id: nextId(s, "cash"),
      teamId: inp.teamId,
      userId,
      type: "ENCAISSEMENT",
      method: inp.method,
      amount: paid,
      reference: number,
      date,
      description: "دفعة بيع",
    });
  }
  if (remaining > 0) {
    const due =
      inp.dueDate ||
      new Date(new Date(date).getTime() + s.settings.defaultDueDays * 864e5)
        .toISOString()
        .slice(0, 10);
    s.credits.unshift({
      id: nextId(s, "cr"),
      clientId: inp.clientId,
      teamId: inp.teamId,
      saleId: id,
      creditStatusId: creditStatusId(s, paid > 0 ? "PARTIAL" : "ACTIVE"),
      totalAmount: remaining,
      paidAmount: 0,
      remainingAmount: remaining,
      dueDate: due,
      createdAt: date,
    });
  }
  for (const pk of inp.packaging.filter((p) => p.typeId && p.quantity > 0)) {
    // Caisses du client : reçues (à lui rendre) ; nos caisses : sorties (à nous rendre)
    const own = isClientBoxType(s, pk.typeId);
    s.packagingMovements.unshift({
      id: nextId(s, "pk"),
      clientId: inp.clientId,
      packagingTypeId: pk.typeId,
      teamId: inp.teamId,
      saleId: id,
      type: own ? "RETOUR" : "SORTIE",
      quantity: pk.quantity,
      date,
      userId,
      notes: own ? `صناديق العميل — عملية بيع ${number}` : `عملية بيع ${number}`,
    });
  }
  // facture associée, créée avec la vente (statut « validée »)
  ajouterFacture(s, s.sales[0]!, "VALIDEE", date);
  audit(
    s,
    userId,
    "إنشاء عملية بيع",
    "عملية بيع",
    id,
    `${number} — الإجمالي ${total} TND, المدفوع ${paid} TND`,
    date,
  );
  return s;
}

// ---------- Modification complète d'une vente / facture ----------
/**
 * Modifie les lignes d'une vente (produits, quantités, prix) et recalcule tout côté serveur :
 *  - stock : la différence avant/après entre ou sort du frigo de la vente (contrôle du stock disponible) ;
 *  - total, payé, reste, statut de la vente ; crédit associé (créé, ajusté ou soldé) ;
 *  - si le nouveau total est inférieur à ce qui a déjà été payé : la différence est remboursée (caisse) ;
 *  - la facture reprend le nouveau montant et redevient « validée ».
 * Impossible sur une vente annulée ou une vente du marché (gérée dans la section Marchés).
 */
export function editSale(
  prev: AppState,
  saleId: ID,
  inp: { items: { productId: ID; quantity: number; unitPrice: number }[]; notes?: string },
  userId: ID,
  date: string,
): AppState {
  const s = structuredClone(prev);
  const sale = s.sales.find((x) => x.id === saleId);
  if (!sale) throw new BusinessError("عملية البيع غير موجودة");
  if (sale.saleStatusId === saleStatusId(s, "CANCELLED"))
    throw new BusinessError("عملية البيع ملغاة");
  if (sale.marketTripId) throw new BusinessError("مبيعات السوق تُدار من قسم الأسواق");
  const items = inp.items.filter((i) => i.productId && i.quantity > 0);
  if (!items.length) throw new BusinessError("أضف منتجاً واحداً على الأقل");
  const anciennes = s.saleItems.filter((i) => i.saleId === saleId);
  // 1) stock : différence par produit dans le frigo de la vente
  const qte = (l: { productId: ID; quantity: number }[], pid: ID) =>
    l.filter((i) => i.productId === pid).reduce((a, i) => a + i.quantity, 0);
  const produits = new Set([...anciennes, ...items].map((i) => i.productId));
  for (const pid of produits) {
    const delta = round(qte(items, pid) - qte(anciennes, pid));
    if (delta > 0 && stockOf(s, pid, sale.frigoId) < delta) {
      const p = s.products.find((x) => x.id === pid);
      throw new BusinessError(
        `مخزون غير كافٍ للمنتج ${p?.name} (${stockOf(s, pid, sale.frigoId)} ${p?.unit} متوفرة في غرفة التبريد)`,
      );
    }
    if (delta !== 0)
      s.stockMovements.unshift({
        id: nextId(s, "mv"),
        productId: pid,
        frigoId: sale.frigoId,
        quantity: Math.abs(delta),
        movementType: delta > 0 ? "SORTIE" : "ENTREE",
        date,
        userId,
        reference: sale.number,
        notes: "تعديل الفاتورة",
      });
  }
  // 2) lignes et total
  s.saleItems = s.saleItems.filter((i) => i.saleId !== saleId);
  for (const i of items)
    s.saleItems.push({
      id: nextId(s, "si"),
      saleId,
      productId: i.productId,
      quantity: i.quantity,
      unitPrice: i.unitPrice,
      total: round(i.quantity * i.unitPrice),
    });
  const ancienTotal = sale.totalAmount;
  const total = round(items.reduce((a, i) => a + i.quantity * i.unitPrice, 0));
  // 3) argent : payé à la vente (P0) + payé sur le crédit (CP)
  const p0 = round(s.payments.filter((p) => p.saleId === saleId).reduce((a, p) => a + p.amount, 0));
  const credit = s.credits.find((c) => c.saleId === saleId);
  const cp = credit?.paidAmount ?? 0;
  const dejaPaye = round(p0 + cp);
  if (total < dejaPaye) {
    const rembourse = round(dejaPaye - total);
    s.cash.unshift({
      id: nextId(s, "cash"),
      teamId: sale.teamId,
      userId,
      type: "DECAISSEMENT",
      method: "ESPECES",
      amount: rembourse,
      reference: sale.number,
      date,
      description: "إرجاع فرق تعديل الفاتورة",
    });
  }
  sale.totalAmount = total;
  sale.paidAmount = round(Math.min(dejaPaye, total));
  sale.remainingAmount = round(total - sale.paidAmount);
  if (inp.notes !== undefined) sale.notes = inp.notes;
  // 4) crédit : toujours égal à ce qui reste dû après le paiement à la vente
  if (credit) {
    credit.totalAmount = round(Math.max(total - p0, cp));
    credit.remainingAmount = round(credit.totalAmount - credit.paidAmount);
    credit.creditStatusId = statutCalcule(s, credit);
  } else if (sale.remainingAmount > 0) {
    s.credits.unshift({
      id: nextId(s, "cr"),
      clientId: sale.clientId,
      teamId: sale.teamId,
      saleId,
      creditStatusId: creditStatusId(s, p0 > 0 ? "PARTIAL" : "ACTIVE"),
      totalAmount: sale.remainingAmount,
      paidAmount: 0,
      remainingAmount: sale.remainingAmount,
      dueDate: new Date(new Date(date).getTime() + s.settings.defaultDueDays * 864e5)
        .toISOString()
        .slice(0, 10),
      createdAt: date,
    });
  }
  const confirmee = sale.saleStatusId === saleStatusId(s, "CONFIRMED");
  sale.saleStatusId = saleStatusId(
    s,
    sale.remainingAmount === 0
      ? "PAID"
      : sale.paidAmount > 0
        ? "PARTIAL"
        : confirmee
          ? "CONFIRMED"
          : "PENDING",
  );
  // 5) facture : nouveau montant, de nouveau « validée »
  for (const fac of s.invoices.filter((x) => x.saleId === saleId)) {
    fac.amount = total;
    fac.status = "VALIDEE";
    fac.notes = "";
    fac.updatedAt = date;
  }
  audit(
    s,
    userId,
    "تعديل الفاتورة",
    "عملية بيع",
    saleId,
    `${sale.number} — الإجمالي ${ancienTotal} TND → ${total} TND`,
    date,
  );
  return s;
}

// ---------- Factures ----------
/** Numéro de facture suivant : FAC-AAAA-0001 (jamais en double) */
function numeroFacture(s: AppState, date: string) {
  const prefixe = `FAC-${date.slice(0, 4)}-`;
  const n = s.invoices
    .filter((f) => f.number.startsWith(prefixe))
    .map((f) => Number(f.number.slice(prefixe.length)))
    .filter(Number.isFinite);
  return `${prefixe}${String(Math.max(0, ...n) + 1).padStart(4, "0")}`;
}
function ajouterFacture(
  s: AppState,
  sale: AppState["sales"][number],
  status: InvoiceStatus,
  date: string,
) {
  s.invoices.unshift({
    id: nextId(s, "fac"),
    number: numeroFacture(s, sale.saleDate || date),
    saleId: sale.id,
    clientId: sale.clientId,
    teamId: sale.teamId,
    amount: sale.totalAmount,
    status,
    date: sale.saleDate || date,
    notes: "",
  });
}
export const invoiceOfSale = (s: AppState, saleId: ID) =>
  s.invoices.find((f) => f.saleId === saleId);

/**
 * Bases créées avant les factures : une facture pour chaque vente qui n'en a pas
 * (annulée si la vente est annulée), numérotées dans l'ordre des ventes.
 * @returns le nombre de factures créées
 */
export function creerFacturesManquantes(s: AppState): number {
  s.invoices ??= [];
  const avec = new Set(s.invoices.map((f) => f.saleId));
  const sans = s.sales
    .filter((v) => !avec.has(v.id))
    .sort((a, b) => a.saleDate.localeCompare(b.saleDate) || a.number.localeCompare(b.number));
  const annulee = saleStatusId(s, "CANCELLED");
  for (const v of sans)
    ajouterFacture(s, v, v.saleStatusId === annulee ? "ANNULEE" : "VALIDEE", v.saleDate);
  return sans.length;
}

/**
 * Statut d'une facture :
 *  - « validée » ↔ « à voir » (avec un motif : ce qu'il faut revoir ou modifier) ;
 *  - « annulée » annule aussi la vente (stock rendu, crédit annulé, remboursement) — définitif.
 */
export function setInvoiceStatus(
  prev: AppState,
  invoiceId: ID,
  status: InvoiceStatus,
  note: string,
  userId: ID,
  date: string,
): AppState {
  const f = prev.invoices.find((x) => x.id === invoiceId);
  if (!f) throw new BusinessError("الفاتورة غير موجودة");
  if (f.status === "ANNULEE") throw new BusinessError("الفاتورة ملغاة: لا يمكن تغييرها");
  if ((status === "A_VOIR" || status === "ANNULEE") && note.trim().length < 3)
    throw new BusinessError("اكتب السبب (3 أحرف على الأقل)");
  if (status === f.status && note === f.notes) return prev;
  if (status === "ANNULEE") {
    // l'annulation de la vente annule aussi la facture (voir cancelSale)
    const s = cancelSale(prev, f.saleId, note, userId, date);
    const fac = s.invoices.find((x) => x.id === invoiceId)!;
    fac.notes = note;
    return s;
  }
  const s = structuredClone(prev);
  const fac = s.invoices.find((x) => x.id === invoiceId)!;
  const avant = fac.status;
  fac.status = status;
  fac.notes = status === "A_VOIR" ? note.trim() : "";
  fac.updatedAt = date;
  const libelle = { VALIDEE: "صالحة", A_VOIR: "للمراجعة", ANNULEE: "ملغاة" };
  audit(
    s,
    userId,
    "تغيير حالة الفاتورة",
    "الفاتورة",
    fac.id,
    `${fac.number}: ${libelle[avant]} → ${libelle[status]}${fac.notes ? ` — ${fac.notes}` : ""}`,
    date,
  );
  return s;
}

export function cancelSale(
  prev: AppState,
  saleId: ID,
  reason: string,
  userId: ID,
  date: string,
): AppState {
  const s = structuredClone(prev);
  const sale = s.sales.find((x) => x.id === saleId);
  if (!sale) throw new BusinessError("عملية البيع غير موجودة");
  if (sale.saleStatusId === saleStatusId(s, "CANCELLED")) return prev;
  const trip = sale.marketTripId ? s.marketTrips.find((t) => t.id === sale.marketTripId) : null;
  // Vente du marché : la marchandise n'est jamais sortie du frigo à la vente (elle était dans le camion).
  // Tant que le jour est ouvert, l'annulation la remet dans le camion (calcul automatique) ;
  // une fois le jour fermé, les comptes du jour sont figés.
  if (trip && trip.status !== "OPEN")
    throw new BusinessError("يوم السوق مغلق: لا يمكن إلغاء مبيعاته");
  sale.saleStatusId = saleStatusId(s, "CANCELLED");
  if (!trip)
    for (const it of s.saleItems.filter((i) => i.saleId === saleId)) {
      s.stockMovements.unshift({
        id: nextId(s, "mv"),
        productId: it.productId,
        frigoId: sale.frigoId,
        quantity: it.quantity,
        movementType: "ENTREE",
        date,
        userId,
        reference: sale.number,
        notes: "إلغاء بيع — إعادة المخزون",
      });
    }
  // Caisses livrées (ou reçues) avec la vente : mouvement inverse, le solde du client revient à l'état d'avant
  for (const pk of prev.packagingMovements.filter((m) => m.saleId === saleId)) {
    s.packagingMovements.unshift({
      id: nextId(s, "pk"),
      clientId: pk.clientId,
      packagingTypeId: pk.packagingTypeId,
      teamId: pk.teamId,
      saleId,
      type: pk.type === "SORTIE" ? "RETOUR" : "SORTIE",
      quantity: pk.quantity,
      date,
      userId,
      notes: `إلغاء بيع ${sale.number}`,
    });
  }
  for (const c of s.credits.filter((c) => c.saleId === saleId))
    c.creditStatusId = creditStatusId(s, "CANCELLED");
  // la facture de la vente est annulée avec elle
  for (const f of s.invoices.filter((x) => x.saleId === saleId)) {
    f.status = "ANNULEE";
    f.notes ||= reason;
    f.updatedAt = date;
  }
  const refunded =
    s.payments.filter((p) => p.saleId === saleId).reduce((a, p) => a + p.amount, 0) +
    s.creditPayments
      .filter((cp) => s.credits.find((c) => c.id === cp.creditId)?.saleId === saleId)
      .reduce((a, p) => a + p.amount, 0);
  if (refunded > 0)
    s.cash.unshift({
      id: nextId(s, "cash"),
      teamId: sale.teamId,
      userId,
      type: "DECAISSEMENT",
      method: "ESPECES",
      amount: round(refunded),
      reference: sale.number,
      date,
      description: "إرجاع مبلغ بيع ملغى",
    });
  audit(
    s,
    userId,
    "إلغاء عملية بيع",
    "عملية بيع",
    saleId,
    `${sale.number} — ${reason || "بدون سبب"}`,
    date,
  );
  return s;
}

/**
 * Statuts qu'on peut choisir à la main pour une vente. « Payée » / « Partielle » sont calculés d'après
 * les paiements, « Annulée » ne s'obtient que par l'annulation (qui rend le stock et annule le crédit) :
 * seul le suivi « En attente » ↔ « Confirmée » reste manuel, et seulement avant tout paiement.
 */
export function saleStatusChoices(s: AppState, sale: { saleStatusId: ID; paidAmount: number }) {
  const code = s.saleStatuses.find((x) => x.id === sale.saleStatusId)?.code;
  if (code === "CANCELLED" || sale.paidAmount > 0) return [sale.saleStatusId];
  return [saleStatusId(s, "PENDING"), saleStatusId(s, "CONFIRMED")];
}

export function setSaleStatus(
  prev: AppState,
  saleId: ID,
  statusId: ID,
  userId: ID,
  date: string,
): AppState {
  const s = structuredClone(prev);
  const sale = s.sales.find((x) => x.id === saleId);
  if (!sale) throw new BusinessError("عملية البيع غير موجودة");
  if (sale.saleStatusId === statusId) return prev;
  if (sale.saleStatusId === saleStatusId(s, "CANCELLED"))
    throw new BusinessError("عملية البيع ملغاة");
  if (!saleStatusChoices(s, sale).includes(statusId))
    throw new BusinessError(
      "الحالة تُحسب تلقائياً من المدفوعات: سجّل دفعة، أو استعمل زر الإلغاء لإلغاء البيع",
    );
  const old = s.saleStatuses.find((x) => x.id === sale.saleStatusId)?.label;
  sale.saleStatusId = statusId;
  audit(
    s,
    userId,
    "تغيير حالة البيع",
    "عملية بيع",
    saleId,
    `${sale.number}: ${old} → ${s.saleStatuses.find((x) => x.id === statusId)?.label}`,
    date,
  );
  return s;
}

// ---------- Credits ----------
export function addCreditPayment(
  prev: AppState,
  inp: { creditId: ID; amount: number; method: PaymentMethod; notes: string },
  userId: ID,
  date: string,
): AppState {
  const s = structuredClone(prev);
  const c = s.credits.find((x) => x.id === inp.creditId);
  if (!c) throw new BusinessError("الدين غير موجود");
  const venteAnnulee =
    !!c.saleId &&
    s.sales.find((x) => x.id === c.saleId)?.saleStatusId === saleStatusId(s, "CANCELLED");
  if (c.creditStatusId === creditStatusId(s, "CANCELLED") || venteAnnulee)
    throw new BusinessError("الدين ملغى: لا يمكن تسجيل دفعة عليه");
  const amount = round(inp.amount);
  if (!(amount > 0)) throw new BusinessError("المبلغ غير صالح");
  if (amount > c.remainingAmount + 1e-9)
    throw new BusinessError(`المبلغ يتجاوز المتبقي للسداد (${c.remainingAmount} TND)`);
  c.paidAmount = round(c.paidAmount + amount);
  c.remainingAmount = round(c.remainingAmount - amount);
  c.creditStatusId = creditStatusId(s, c.remainingAmount === 0 ? "PAID" : "PARTIAL");
  s.creditPayments.unshift({
    id: nextId(s, "cp"),
    creditId: c.id,
    clientId: c.clientId,
    teamId: c.teamId,
    userId,
    amount,
    paymentDate: date,
    paymentMethod: inp.method,
    notes: inp.notes,
  });
  if (c.saleId) {
    const sale = s.sales.find((x) => x.id === c.saleId);
    if (sale) {
      sale.paidAmount = round(sale.paidAmount + amount);
      sale.remainingAmount = round(sale.remainingAmount - amount);
      sale.saleStatusId = saleStatusId(s, sale.remainingAmount === 0 ? "PAID" : "PARTIAL");
    }
  }
  s.cash.unshift({
    id: nextId(s, "cash"),
    teamId: c.teamId,
    userId,
    type: "ENCAISSEMENT",
    method: inp.method,
    amount,
    reference: c.saleId ? (s.sales.find((x) => x.id === c.saleId)?.number ?? "دين") : "دين",
    date,
    description: "سداد دين",
  });
  audit(
    s,
    userId,
    "إضافة دفعة",
    "دين",
    c.id,
    `${amount} TND — المتبقي ${c.remainingAmount} TND`,
    date,
  );
  return s;
}

export function addManualCredit(
  prev: AppState,
  inp: { clientId: ID; teamId: ID; amount: number; dueDate: string; notes: string },
  userId: ID,
  date: string,
): AppState {
  if (isMarketClient(prev, inp.clientId))
    throw new BusinessError("هذا العميل تابع لسوق: ديونه تُدار من قسم الأسواق");
  return manualCredit(prev, inp, userId, date);
}
/** Dette manuelle (aussi utilisée par les échéances, y compris celles d'un marché) */
export function manualCredit(
  prev: AppState,
  inp: { clientId: ID; teamId: ID; amount: number; dueDate: string; notes: string },
  userId: ID,
  date: string,
): AppState {
  const s = structuredClone(prev);
  if (!inp.clientId || !inp.teamId || !(inp.amount > 0))
    throw new BusinessError("العميل وغرفة التبريد والمبلغ مطلوبة");
  const id = nextId(s, "cr");
  s.credits.unshift({
    id,
    clientId: inp.clientId,
    teamId: inp.teamId,
    creditStatusId: creditStatusId(s, "ACTIVE"),
    totalAmount: inp.amount,
    paidAmount: 0,
    remainingAmount: inp.amount,
    dueDate: inp.dueDate,
    createdAt: date,
    notes: inp.notes,
  });
  audit(s, userId, "إنشاء دين", "دين", id, `${inp.amount} TND`, date);
  return s;
}

/** Statut d'un crédit d'après ses montants (« En retard » se calcule à l'affichage avec la date) */
const statutCalcule = (s: AppState, c: Credit) =>
  creditStatusId(s, c.remainingAmount <= 0 ? "PAID" : c.paidAmount > 0 ? "PARTIAL" : "ACTIVE");

/**
 * Statuts qu'on peut choisir à la main pour un crédit. « Payé » / « Partiel » sont calculés d'après les
 * paiements. Un crédit lié à une vente suit la vente (il est annulé par l'annulation de la vente).
 * Un crédit manuel peut être annulé (dette abandonnée) puis réactivé.
 */
export function creditStatusChoices(s: AppState, c: Credit) {
  if (c.saleId) return [c.creditStatusId];
  if (c.creditStatusId === creditStatusId(s, "CANCELLED"))
    return [c.creditStatusId, statutCalcule(s, c)];
  return [c.creditStatusId, creditStatusId(s, "CANCELLED")];
}

export function setCreditStatus(
  prev: AppState,
  creditId: ID,
  statusId: ID,
  userId: ID,
  date: string,
): AppState {
  const s = structuredClone(prev);
  const c = s.credits.find((x) => x.id === creditId);
  if (!c) throw new BusinessError("الدين غير موجود");
  if (c.creditStatusId === statusId) return prev;
  if (c.saleId)
    throw new BusinessError("دين مرتبط ببيع: يُسدَّد بتسجيل دفعة، ويُلغى بإلغاء عملية البيع");
  if (!creditStatusChoices(s, c).includes(statusId))
    throw new BusinessError("الحالة تُحسب تلقائياً من المدفوعات: سجّل دفعة");
  c.creditStatusId = statusId;
  audit(
    s,
    userId,
    "تعديل دين",
    "دين",
    creditId,
    `الحالة ← ${s.creditStatuses.find((x) => x.id === statusId)?.label}`,
    date,
  );
  return s;
}

// ---------- Stock ----------
export function addStockMovement(
  prev: AppState,
  inp: {
    productId: ID;
    frigoId: ID;
    toFrigoId?: ID;
    quantity: number;
    movementType: StockMovementType;
    reference: string;
    notes: string;
  },
  userId: ID,
  date: string,
): AppState {
  const s = structuredClone(prev);
  if (!inp.productId || !inp.frigoId || !inp.quantity)
    throw new BusinessError("المنتج وغرفة التبريد والكمية مطلوبة");
  if (inp.movementType !== "AJUSTEMENT" && inp.quantity < 0)
    throw new BusinessError("يجب أن تكون الكمية موجبة");
  if (inp.movementType === "TRANSFERT") {
    if (!inp.toFrigoId || inp.toFrigoId === inp.frigoId)
      throw new BusinessError("اختر غرفة تبريد وجهة مختلفة");
  }
  const av = stockOf(s, inp.productId, inp.frigoId);
  const out =
    inp.movementType === "SORTIE" || inp.movementType === "TRANSFERT"
      ? inp.quantity
      : inp.movementType === "AJUSTEMENT" && inp.quantity < 0
        ? -inp.quantity
        : 0;
  if (out > av) throw new BusinessError(`مخزون غير كافٍ (${av} متوفرة)`);
  const id = nextId(s, "mv");
  // référence automatique (MVT-AAAA-0001) sauf mouvement créé par une autre opération (vente, produit…)
  const reference =
    inp.reference ||
    prochaineReference(
      s.stockMovements.map((m) => m.reference),
      "MVT",
      date,
    );
  s.stockMovements.unshift({ id, ...inp, reference, date, userId });
  const p = s.products.find((x) => x.id === inp.productId)?.name;
  audit(
    s,
    userId,
    "تعديل المخزون",
    "المخزون",
    id,
    `${inp.movementType} ${inp.quantity} — ${p}`,
    date,
  );
  return s;
}

// ---------- Produit + stock dans un frigo (un seul enregistrement) ----------
/**
 * Crée ou modifie un produit et, si une quantité est saisie, l'entre directement dans le frigo choisi
 * (mouvement ENTREE). Évite d'aller dans « Mouvements » après la création du produit.
 */
export function saveProduct(
  prev: AppState,
  item: Omit<Product, "id"> & { id?: ID },
  stock: { frigoId: ID; quantity: number } | null,
  userId: ID,
  date: string,
): AppState {
  let s = upsert(prev, "products", item, userId, date);
  if (stock && stock.quantity > 0) {
    const productId = item.id ?? s.products[0]!.id; // nouveau produit : ajouté en tête de liste
    s = addStockMovement(
      s,
      {
        productId,
        frigoId: stock.frigoId,
        quantity: stock.quantity,
        movementType: "ENTREE",
        reference: s.products.find((p) => p.id === productId)?.reference ?? "",
        notes: item.id ? "إضافة من بطاقة المنتج" : "مخزون أولي",
      },
      userId,
      date,
    );
  }
  return s;
}

// ---------- Packaging ----------
export function addPackMovement(
  prev: AppState,
  inp: {
    clientId: ID;
    packagingTypeId: ID;
    teamId: ID;
    type: "SORTIE" | "RETOUR";
    quantity: number;
    notes: string;
  },
  userId: ID,
  date: string,
): AppState {
  const s = structuredClone(prev);
  if (!inp.clientId || !inp.packagingTypeId || !inp.teamId || !(inp.quantity > 0))
    throw new BusinessError("كل الحقول مطلوبة");
  const own = isClientBoxType(s, inp.packagingTypeId);
  if (own && inp.type === "SORTIE") {
    const b = clientBoxBalance(s, { clientId: inp.clientId, teamId: inp.teamId });
    if (inp.quantity > b.owed)
      throw new BusinessError(`لدينا فقط ${b.owed} من صناديق هذا العميل لهذا الفريق`);
  }
  if (!own && inp.type === "RETOUR") {
    const b = packBalance(s, {
      clientId: inp.clientId,
      typeId: inp.packagingTypeId,
      teamId: inp.teamId,
    });
    if (inp.quantity > b.remaining)
      throw new BusinessError(`لدى العميل فقط ${b.remaining} صناديق من هذا النوع لهذا الفريق`);
  }
  const id = nextId(s, "pk");
  s.packagingMovements.unshift({ id, ...inp, date, userId });
  const t = s.packagingTypes.find((x) => x.id === inp.packagingTypeId)?.name;
  const action = own
    ? inp.type === "RETOUR"
      ? "استلام صناديق العميل"
      : "إرجاع صناديق العميل إليه"
    : inp.type === "RETOUR"
      ? "إرجاع صناديق"
      : "تسليم صناديق";
  audit(s, userId, action, "صندوق", id, `${inp.quantity} × ${t}`, date);
  return s;
}

// ---------- Cash ----------
/** Solde de la caisse d'un Frigo : encaissements − décaissements */
export const cashBalance = (s: AppState, teamId: ID) =>
  round(
    s.cash
      .filter((c) => c.teamId === teamId)
      .reduce((a, c) => a + (c.type === "ENCAISSEMENT" ? c.amount : -c.amount), 0),
  );

export function addCash(
  prev: AppState,
  inp: {
    teamId: ID;
    type: "ENCAISSEMENT" | "DECAISSEMENT";
    method: PaymentMethod;
    amount: number;
    reference: string;
    description: string;
  },
  userId: ID,
  date: string,
): AppState {
  const s = structuredClone(prev);
  if (!inp.teamId || !(inp.amount > 0)) throw new BusinessError("غرفة التبريد والمبلغ مطلوبان");
  if (inp.type === "DECAISSEMENT") {
    // on ne peut pas sortir plus d'argent qu'il n'y en a dans la caisse de ce Frigo
    const solde = cashBalance(s, inp.teamId);
    if (inp.amount > solde + 1e-9)
      throw new BusinessError(`رصيد الصندوق غير كافٍ (${solde} TND متوفرة)`);
  }
  const id = nextId(s, "cash");
  // référence automatique (CAI-AAAA-0001)
  const reference = prochaineReference(
    s.cash.map((c) => c.reference),
    "CAI",
    date,
  );
  s.cash.unshift({ id, ...inp, reference, userId, date });
  audit(
    s,
    userId,
    inp.type === "ENCAISSEMENT" ? "قبض يدوي" : "صرف",
    "الصندوق المالي",
    id,
    `${inp.amount} TND — ${inp.description}`,
    date,
  );
  return s;
}

// ---------- Generic CRUD ----------
/* eslint-disable @typescript-eslint/no-explicit-any */
export type Coll =
  "clients" | "products" | "frigos" | "packagingTypes" | "teams" | "users" | "roles";
const LABEL: Record<Coll, string> = {
  clients: "العميل",
  products: "المنتج",
  frigos: "غرفة التبريد",
  packagingTypes: "نوع الصندوق",
  teams: "غرفة التبريد",
  users: "المستخدم",
  roles: "الدور",
};

export function upsert(prev: AppState, coll: Coll, item: any, userId: ID, date: string): AppState {
  type T = { id: ID };
  // un client de l’application n’est pas un client de marché : pas de « marché » dans son adresse
  if (coll === "clients") {
    const old = item.id ? prev.clients.find((c) => c.id === item.id) : undefined;
    const marche = item.marketId ?? old?.marketId;
    if (!marche && /سوق|march[ée]/i.test(String(item.address ?? "")))
      throw new BusinessError(
        "عنوان عميل التطبيق لا يذكر السوق: عملاء الأسواق يُضافون من قسم الأسواق",
      );
  }
  const s = structuredClone(prev);
  const list = s[coll] as unknown as T[];
  if (item.id) {
    const i = list.findIndex((x) => x.id === item.id);
    const old = list[i] as unknown as Record<string, unknown>;
    let details = "تحديث";
    if (
      coll === "products" &&
      old["salePrice"] !== (item as unknown as Record<string, unknown>)["salePrice"]
    ) {
      details = `السعر ${old["salePrice"]} → ${(item as unknown as Record<string, unknown>)["salePrice"]} TND`;
      audit(s, userId, "تعديل سعر المنتج", LABEL[coll], item.id, details, date);
    } else
      audit(s, userId, `تعديل ${LABEL[coll].toLowerCase()}`, LABEL[coll], item.id, details, date);
    list[i] = { ...list[i], ...item } as T;
  } else {
    const id = nextId(s, coll.slice(0, 3));
    list.unshift({ ...(item as object), id } as T);
    audit(
      s,
      userId,
      `إنشاء ${LABEL[coll].toLowerCase()}`,
      LABEL[coll],
      id,
      String((item as Record<string, unknown>)["name"] ?? ""),
      date,
    );
  }
  return s;
}

export function remove(prev: AppState, coll: Coll, id: ID, userId: ID, date: string): AppState {
  const s = structuredClone(prev);
  const used =
    (coll === "clients" &&
      (s.sales.some((x) => x.clientId === id) ||
        s.packagingMovements.some((x) => x.clientId === id))) ||
    (coll === "products" && s.saleItems.some((x) => x.productId === id)) ||
    (coll === "frigos" && s.stockMovements.some((x) => x.frigoId === id || x.toFrigoId === id)) ||
    (coll === "packagingTypes" && s.packagingMovements.some((x) => x.packagingTypeId === id)) ||
    (coll === "teams" && s.sales.some((x) => x.teamId === id));
  if (used) throw new BusinessError("العنصر مستخدم في عمليات: عطّله بدلاً من حذفه");
  (s[coll] as { id: ID }[]) = (s[coll] as { id: ID }[]).filter((x) => x.id !== id);
  audit(s, userId, `حذف ${LABEL[coll].toLowerCase()}`, LABEL[coll], id, "", date);
  return s;
}
