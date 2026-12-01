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
  const somme = (k: "totalAmount" | "paidAmount" | "remainingAmount") =>
    credits.reduce((a, c) => a + c[k], 0);
  const marche = (c: Credit) =>
    c.marketId ??
    L.client.get(c.clientId)?.marketId ??
    state.marketTrips.find((t) => t.id === (c.saleId ? L.sale.get(c.saleId)?.marketTripId : ""))
      ?.marketId ??
    "";

  return createPortal(
    <div className="zone-impression text-sm text-black">
      <div className="mb-4 flex items-start justify-between border-b pb-3">
        <p className="text-lg font-bold">{translate(state.settings.companyName)}</p>
        <div className="text-end">
          <p className="text-lg font-bold">{titre}</p>
          <p>{dateFr(new Date().toISOString())}</p>
        </div>
      </div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="border-b">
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
              <th key={h} className={i > 3 && i < 7 ? "p-1 text-end" : "p-1 text-start"}>
                {translate(h)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {credits.map((c) => {
            const paiements = details
              ? state.creditPayments
                  .filter((p) => p.creditId === c.id)
                  .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate))
              : [];
            // historique du crédit : produits achetés lors de la vente
            const achats =
              details && c.saleId
                ? state.saleItems
                    .filter((i) => i.saleId === c.saleId)
                    .map(
                      (i) =>
                        `${translate(L.product.get(i.productId)?.name ?? "")} ${i.quantity} kg × ${dt(i.unitPrice)} = ${dt(i.total)}`,
                    )
                    .join(" · ")
                : "";
            return [
              <tr key={c.id} className="border-b">
                <td className="p-1">{translate(L.client.get(c.clientId)?.name ?? "")}</td>
                <td className="p-1">{translate(L.market.get(marche(c))?.name ?? "—")}</td>
                <td className="p-1">
                  {c.saleId ? L.sale.get(c.saleId)?.number : translate("يدوي")}
                </td>
                <td className="p-1">{dateFr(c.createdAt)}</td>
                <td className="p-1 text-end">{dt(c.totalAmount)}</td>
                <td className="p-1 text-end">{dt(c.paidAmount)}</td>
                <td className="p-1 text-end font-bold">{dt(c.remainingAmount)}</td>
                <td className="p-1">{dateFr(c.dueDate)}</td>
              </tr>,
              ...(achats
                ? [
                    <tr key={c.id + "_achats"} className="text-xs">
                      <td className="p-1" />
                      <td className="p-1" colSpan={7}>
                        {translate("المشتريات")} : {achats}
                      </td>
                    </tr>,
                  ]
                : []),
              ...paiements.map((p) => (
                <tr key={p.id} className="text-xs">
                  <td className="p-1" />
                  <td className="p-1" colSpan={3}>
                    {translate("سداد دين")} · {dateTimeFr(p.paymentDate)} ·{" "}
                    {methodeLabel(p.paymentMethod)}
                  </td>
                  <td className="p-1" />
                  <td className="p-1 text-end">{dt(p.amount)}</td>
                  <td className="p-1" colSpan={2} />
                </tr>
              )),
            ];
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 font-bold">
            <td className="p-1" colSpan={4}>
              {translate("المجموع")} ({credits.length})
            </td>
            <td className="p-1 text-end">{dt(somme("totalAmount"))}</td>
            <td className="p-1 text-end">{dt(somme("paidAmount"))}</td>
            <td className="p-1 text-end">{dt(somme("remainingAmount"))}</td>
            <td className="p-1" />
          </tr>
        </tfoot>
      </table>
      <div className="mt-10 flex justify-between text-xs">
        <span>{translate("إمضاء العميل")}</span>
        <span>{translate("الإمضاء")}</span>
      </div>
    </div>,
    document.body,
  );
}
