import { Text, translate, useLanguage } from "@/lib/i18n";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CreditCard, Printer, ShoppingCart, Wallet } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useApp, useLookups } from "@/store/store";
import { clientHistory } from "@/services/markets";
import { effectiveCreditCode } from "@/services/ops";
import type { Credit, ID } from "@/types";
import { DataTable } from "@/components/app/DataTable";
import { Kpi, Status } from "@/components/app/ui";
import { dateFr, dateTimeFr, dt, methodeLabel } from "@/lib/format";

/** Historique d'un client de marché : achats et dettes, avec impression du relevé de dettes. */
export function ClientHistorique({ clientId, onClose }: { clientId: ID; onClose: () => void }) {
  useLanguage();
  const { state } = useApp();
  const L = useLookups();
  const [imprimer, setImprimer] = useState<{ credits: Credit[]; titre: string } | null>(null);
  const client = L.client.get(clientId);
  const h = clientHistory(state, clientId);
  const today = new Date().toISOString().slice(0, 10);
  const produits = (saleId: ID) =>
    state.saleItems
      .filter((i) => i.saleId === saleId)
      .map((i) => `${translate(L.product.get(i.productId)?.name ?? "")} ${i.quantity}kg`)
      .join(", ");
  const nomClient = translate(client?.name ?? "");

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {translate("سجل العميل")} · {nomClient}
          </DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          {client?.phone || "—"} · {translate(client?.address ?? "") || "—"} ·{" "}
          {translate(L.market.get(client?.marketId ?? "")?.name ?? "")}
        </p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Kpi
            label={translate("مجموع المشتريات")}
            value={`${h.sales.length} · ${dt(h.achats)}`}
            icon={ShoppingCart}
          />
          <Kpi label={translate("المدفوع")} value={dt(h.paye)} icon={Wallet} tone="leaf" />
          <Kpi
            label={translate("الدين المتبقي")}
            value={dt(h.dette)}
            icon={CreditCard}
            tone="destructive"
          />
        </div>
        <Tabs defaultValue="achats">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <TabsList>
              <TabsTrigger value="achats">
                {translate("المشتريات")} ({h.sales.length})
              </TabsTrigger>
              <TabsTrigger value="credits">
                {translate("الديون")} ({h.credits.length})
              </TabsTrigger>
            </TabsList>
            <Button
              variant="outline"
              size="sm"
              disabled={!h.credits.length}
              onClick={() =>
                setImprimer({
                  credits: h.credits,
                  titre: `${translate("كشف ديون العميل")} — ${nomClient}`,
                })
              }
            >
              <Printer className="size-4" />
              <Text>{"طباعة كل الديون"}</Text>
            </Button>
          </div>
          <TabsContent value="achats" className="pt-3">
            <DataTable
              rows={h.sales}
              columns={[
                { header: translate("الرقم"), cell: (s) => s.number },
                {
                  header: translate("التاريخ"),
                  cell: (s) => dateFr(s.saleDate),
                  sort: (s) => s.saleDate,
                },
                { header: translate("المنتجات"), cell: (s) => produits(s.id) },
                { header: translate("الإجمالي"), cell: (s) => dt(s.totalAmount) },
                { header: translate("المدفوع"), cell: (s) => dt(s.paidAmount) },
                {
                  header: translate("المتبقي"),
                  cell: (s) => (
                    <b className={s.remainingAmount > 0 ? "text-destructive" : ""}>
                      {dt(s.remainingAmount)}
                    </b>
                  ),
                },
                {
                  header: translate("الحالة"),
                  cell: (s) => (
                    <Status
                      value={L.saleStatus.get(s.saleStatusId)?.code ?? ""}
                      label={L.saleStatus.get(s.saleStatusId)?.label}
                    />
                  ),
                },
              ]}
            />
          </TabsContent>
          <TabsContent value="credits" className="pt-3">
            <DataTable
              rows={h.credits}
              columns={[
                {
                  header: translate("عملية بيع"),
                  cell: (c) => (c.saleId ? L.sale.get(c.saleId)?.number : translate("يدوي")),
                },
                {
                  header: translate("التاريخ"),
                  cell: (c) => dateFr(c.createdAt),
                  sort: (c) => c.createdAt,
                },
                { header: translate("الإجمالي"), cell: (c) => dt(c.totalAmount) },
                { header: translate("المدفوع"), cell: (c) => dt(c.paidAmount) },
                {
                  header: translate("المتبقي"),
                  cell: (c) => (
                    <b className={c.remainingAmount > 0 ? "text-destructive" : ""}>
                      {dt(c.remainingAmount)}
                    </b>
                  ),
                },
                { header: translate("تاريخ الاستحقاق"), cell: (c) => dateFr(c.dueDate) },
                {
                  header: translate("الحالة"),
                  cell: (c) => <Status value={effectiveCreditCode(state, c, today)} />,
                },
                {
                  header: "",
                  cell: (c) => (
                    <Button
                      size="icon"
                      variant="ghost"
                      title={translate("طباعة الدين")}
                      aria-label={translate("طباعة الدين")}
                      onClick={() =>
                        setImprimer({
                          credits: [c],
                          titre: `${translate("بطاقة دين")} — ${nomClient}`,
                        })
                      }
                    >
                      <Printer className="size-4" />
                    </Button>
                  ),
                },
              ]}
            />
          </TabsContent>
        </Tabs>
        {imprimer && (
          <CreditsImprimables
            credits={imprimer.credits}
            titre={imprimer.titre}
            details
            onDone={() => setImprimer(null)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Impression d'une fiche de dette, du relevé d'un client ou de toute une liste.
 * Seule cette zone est visible à l'impression (classe « impression-facture », voir styles.css).
 * `details` : ajoute sous chaque dette ses paiements.
 */
export function CreditsImprimables({
  credits,
  titre,
  details = false,
  onDone,
}: {
  credits: Credit[];
  titre: string;
  details?: boolean;
  onDone: () => void;
}) {
  useLanguage();
  const { state } = useApp();
  const L = useLookups();
  // une seule impression par ouverture, même si le parent se ré-affiche
  const fini = useRef(onDone);
  fini.current = onDone;
  useEffect(() => {
    document.body.classList.add("impression-facture");
    const fin = () => {
      document.body.classList.remove("impression-facture");
      fini.current();
    };
    window.addEventListener("afterprint", fin, { once: true });
    const t = setTimeout(() => window.print(), 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener("afterprint", fin);
      document.body.classList.remove("impression-facture");
    };
  }, []);
  const today = new Date().toISOString().slice(0, 10);
  const somme = (k: "totalAmount" | "paidAmount" | "remainingAmount") =>
    credits.reduce((a, c) => a + c[k], 0);
  const marche = (c: Credit) =>
    c.marketId ??
    L.client.get(c.clientId)?.marketId ??
    state.marketTrips.find((t) => t.id === (c.saleId ? L.sale.get(c.saleId)?.marketTripId : ""))
      ?.marketId ??
    "";
  const statut = (c: Credit) => {
    const code = effectiveCreditCode(state, c, today);
    return {
      code,
      label: translate(state.creditStatuses.find((x) => x.code === code)?.label ?? code),
    };
  };
  // un seul client → carte client en tête et colonne « client » inutile
  const clientIds = [...new Set(credits.map((c) => c.clientId))];
  const client = clientIds.length === 1 ? L.client.get(clientIds[0]!) : undefined;
  const marcheClient = client ? L.market.get(marche(credits[0]!))?.name : undefined;

  return createPortal(
    <div className="zone-impression fiche-credit text-[12px] leading-relaxed text-[#1f2937]">
      {/* en-tête : titre et date (sans nom de société) */}
      <div className="flex items-end justify-between rounded-t-xl bg-[#2E7D32] px-5 py-4 text-white">
        <div>
          <p className="text-[11px] uppercase tracking-widest opacity-80">
            {translate(details ? "كشف حساب العميل" : "قائمة الديون")}
          </p>
          <p className="text-xl font-bold">{titre}</p>
        </div>
        <div className="text-end text-[11px]">
          <p className="opacity-80">{translate("تاريخ الطباعة")}</p>
          <p className="font-semibold">{dateFr(new Date().toISOString())}</p>
        </div>
      </div>

      {/* carte client */}
      {client && (
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 border-x border-b border-[#d1d5db] px-5 py-3">
          <p>
            <span className="text-[#6b7280]">{translate("العميل")} : </span>
            <b className="text-[14px]">{translate(client.name)}</b>
          </p>
          <p>
            <span className="text-[#6b7280]">{translate("الهاتف")} : </span>
            <span dir="ltr">{client.phone || "—"}</span>
          </p>
          <p>
            <span className="text-[#6b7280]">{translate("العنوان")} : </span>
            {translate(client.address ?? "") || "—"}
          </p>
          {marcheClient && (
            <p>
              <span className="text-[#6b7280]">{translate("السوق")} : </span>
              {translate(marcheClient)}
            </p>
          )}
        </div>
      )}

      {/* résumé */}
      <div className="mt-4 grid grid-cols-3 gap-3">
        <Case label="الإجمالي" valeur={dt(somme("totalAmount"))} />
        <Case label="المدفوع" valeur={dt(somme("paidAmount"))} couleur="#2E7D32" />
        <Case label="المتبقي للدفع" valeur={dt(somme("remainingAmount"))} couleur="#b91c1c" fort />
      </div>

      {details ? (
        // une carte par crédit : produits achetés et paiements
        <div className="mt-4 space-y-4">
          {credits.map((c) => {
            const vente = c.saleId ? L.sale.get(c.saleId) : undefined;
            const lignes = c.saleId ? state.saleItems.filter((i) => i.saleId === c.saleId) : [];
            const paiements = state.creditPayments
              .filter((p) => p.creditId === c.id)
              .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate));
            const st = statut(c);
            // payé le jour de l’achat = paiements de la vente (hors versements sur le crédit)
            const payeAchat = c.saleId
              ? state.payments
                  .filter((p) => p.saleId === c.saleId)
                  .reduce((x, p) => x + p.amount, 0)
              : 0;
            return (
              <div
                key={c.id}
                className="break-inside-avoid overflow-hidden rounded-lg border border-[#d1d5db]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#f3f4f6] px-4 py-2">
                  <p className="font-semibold">
                    {vente ? `${translate("عملية بيع")} ${vente.number}` : translate("دين يدوي")} ·{" "}
                    {dateFr(c.createdAt)}
                  </p>
                  <p className="flex items-center gap-3">
                    <span>
                      {translate("تاريخ الاستحقاق")} : <b>{dateFr(c.dueDate)}</b>
                    </span>
                    <Pastille code={st.code} label={st.label} />
                  </p>
                </div>
                {lignes.length > 0 && (
                  <table className="w-full border-collapse">
                    <thead>
                      <tr className="border-b border-[#e5e7eb] text-[11px] text-[#6b7280]">
                        <th className="px-4 py-1.5 text-start">{translate("المنتج")}</th>
                        <th className="px-4 py-1.5 text-end">{translate("الكمية")}</th>
                        <th className="px-4 py-1.5 text-end">{translate("سعر الوحدة")}</th>
                        <th className="px-4 py-1.5 text-end">{translate("المبلغ")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lignes.map((i) => (
                        <tr key={i.id} className="border-b border-[#f3f4f6]">
                          <td className="px-4 py-1.5">
                            {translate(L.product.get(i.productId)?.name ?? "")}
                          </td>
                          <td className="px-4 py-1.5 text-end">
                            {i.quantity} {translate(L.product.get(i.productId)?.unit ?? "kg")}
                          </td>
                          <td className="px-4 py-1.5 text-end">{dt(i.unitPrice)}</td>
                          <td className="px-4 py-1.5 text-end">{dt(i.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <div className="space-y-1 px-4 py-2">
                  {vente && <Ligne label="مبلغ الشراء" valeur={dt(vente.totalAmount)} />}
                  {vente && payeAchat > 0 && (
                    <Ligne label="مدفوع عند الشراء" valeur={`− ${dt(payeAchat)}`} />
                  )}
                  <Ligne label="مبلغ الدين" valeur={dt(c.totalAmount)} gras />
                  {paiements.map((p) => (
                    <Ligne
                      key={p.id}
                      label={`${translate("سداد")} · ${dateTimeFr(p.paymentDate)} · ${methodeLabel(p.paymentMethod)}`}
                      valeur={`− ${dt(p.amount)}`}
                      couleur="#2E7D32"
                    />
                  ))}
                  <div className="mt-1 flex justify-between rounded-md bg-[#fef2f2] px-3 py-1.5 text-[13px] font-bold text-[#b91c1c]">
                    <span>{translate("المتبقي للدفع")}</span>
                    <span>{dt(c.remainingAmount)}</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        // liste : un tableau clair, une ligne par crédit
        <table className="mt-4 w-full border-collapse overflow-hidden rounded-lg">
          <thead>
            <tr className="bg-[#f3f4f6] text-[11px] text-[#374151]">
              {[
                "العميل",
                "السوق",
                "عملية بيع",
                "التاريخ",
                "الإجمالي",
                "المدفوع",
                "المتبقي",
                "تاريخ الاستحقاق",
              ].map((h, i) => (
                <th key={h} className={`px-2 py-2 ${i > 3 && i < 7 ? "text-end" : "text-start"}`}>
                  {translate(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {credits.map((c, n) => (
              <tr key={c.id} className={n % 2 ? "bg-[#fafafa]" : ""}>
                <td className="px-2 py-1.5 font-medium">
                  {translate(L.client.get(c.clientId)?.name ?? "")}
                </td>
                <td className="px-2 py-1.5">{translate(L.market.get(marche(c))?.name ?? "—")}</td>
                <td className="px-2 py-1.5">
                  {c.saleId ? L.sale.get(c.saleId)?.number : translate("يدوي")}
                </td>
                <td className="px-2 py-1.5">{dateFr(c.createdAt)}</td>
                <td className="px-2 py-1.5 text-end">{dt(c.totalAmount)}</td>
                <td className="px-2 py-1.5 text-end">{dt(c.paidAmount)}</td>
                <td className="px-2 py-1.5 text-end font-bold text-[#b91c1c]">
                  {dt(c.remainingAmount)}
                </td>
                <td className="px-2 py-1.5">{dateFr(c.dueDate)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-[#2E7D32] font-bold">
              <td className="px-2 py-2" colSpan={4}>
                {translate("المجموع")} ({credits.length})
              </td>
              <td className="px-2 py-2 text-end">{dt(somme("totalAmount"))}</td>
              <td className="px-2 py-2 text-end">{dt(somme("paidAmount"))}</td>
              <td className="px-2 py-2 text-end text-[#b91c1c]">{dt(somme("remainingAmount"))}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      )}

      {/* signature du client */}
      <div className="mt-10 flex justify-end">
        <div className="w-56 border-t border-[#9ca3af] pt-1 text-center text-[11px] text-[#6b7280]">
          {translate("إمضاء العميل")}
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Case({
  label,
  valeur,
  couleur = "#1f2937",
  fort = false,
}: {
  label: string;
  valeur: string;
  couleur?: string;
  fort?: boolean;
}) {
  return (
    <div
      className="rounded-lg border px-3 py-2"
      style={{ borderColor: fort ? couleur : "#d1d5db", background: fort ? "#fef2f2" : "white" }}
    >
      <p className="text-[11px] text-[#6b7280]">{translate(label)}</p>
      <p className="text-[15px] font-bold" style={{ color: couleur }}>
        {valeur}
      </p>
    </div>
  );
}

function Ligne({
  label,
  valeur,
  gras = false,
  couleur,
}: {
  label: string;
  valeur: string;
  gras?: boolean;
  couleur?: string;
}) {
  return (
    <div
      className={`flex justify-between px-3 ${gras ? "font-semibold" : ""}`}
      style={{ color: couleur }}
    >
      <span>{translate(label)}</span>
      <span>{valeur}</span>
    </div>
  );
}

const PASTILLE: Record<string, string> = {
  PAID: "#2E7D32",
  PARTIAL: "#b45309",
  ACTIVE: "#1d4ed8",
  OVERDUE: "#b91c1c",
  CANCELLED: "#6b7280",
};
function Pastille({ code, label }: { code: string; label: string }) {
  const c = PASTILLE[code] ?? "#6b7280";
  return (
    <span
      className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
      style={{ color: c, borderColor: c }}
    >
      {label}
    </span>
  );
}
