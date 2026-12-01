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

  // titre de l'onglet pendant l'impression : le navigateur l'imprime en haut de page
  useEffect(() => {
    const avant = document.title;
    document.title = titre;
    return () => {
      document.title = avant;
    };
  }, [titre]);
  const totalVerse = somme("paidAmount");
  const bord = "border border-black";

  return createPortal(
    <div className="zone-impression text-[12px] leading-snug text-black">
      {/* en-tête formel : titre centré, date et nombre de crédits (aucun nom de société) */}
      <div className="border-b-[3px] border-double border-black pb-3 text-center">
        <p className="text-[20px] font-bold uppercase tracking-[0.15em]">
          {translate(
            details ? (credits.length === 1 ? "بطاقة دين" : "كشف حساب العميل") : "قائمة الديون",
          )}
        </p>
      </div>
      <div className="mt-2 flex justify-between text-[11px]">
        <span>
          {translate("التاريخ")} : <b>{dateFr(new Date().toISOString())}</b>
        </span>
        <span>
          {translate("عدد الديون")} : <b>{credits.length}</b>
        </span>
      </div>

      {/* identification du client */}
      {client && (
        <table className="mt-4 w-full border-collapse">
          <tbody>
            <tr>
              <th className={`${bord} w-1/5 bg-[#f2f2f2] px-2 py-1 text-start`}>
                {translate("العميل")}
              </th>
              <td className={`${bord} px-2 py-1 font-bold`}>{translate(client.name)}</td>
              <th className={`${bord} w-1/5 bg-[#f2f2f2] px-2 py-1 text-start`}>
                {translate("الهاتف")}
              </th>
              <td className={`${bord} px-2 py-1`} dir="ltr">
                {client.phone || "—"}
              </td>
            </tr>
            <tr>
              <th className={`${bord} bg-[#f2f2f2] px-2 py-1 text-start`}>
                {translate("العنوان")}
              </th>
              <td className={`${bord} px-2 py-1`}>{translate(client.address ?? "") || "—"}</td>
              <th className={`${bord} bg-[#f2f2f2] px-2 py-1 text-start`}>{translate("السوق")}</th>
              <td className={`${bord} px-2 py-1`}>
                {marcheClient ? translate(marcheClient) : "—"}
              </td>
            </tr>
          </tbody>
        </table>
      )}

      {details ? (
        <div className="mt-5 space-y-5">
          {credits.map((c, n) => {
            const vente = c.saleId ? L.sale.get(c.saleId) : undefined;
            const lignes = c.saleId ? state.saleItems.filter((i) => i.saleId === c.saleId) : [];
            const paiements = state.creditPayments
              .filter((p) => p.creditId === c.id)
              .sort((a, b) => a.paymentDate.localeCompare(b.paymentDate));
            const st = statut(c);
            // payé le jour de l'achat = paiements de la vente (hors versements sur le crédit)
            const payeAchat = c.saleId
              ? state.payments
                  .filter((p) => p.saleId === c.saleId)
                  .reduce((x, p) => x + p.amount, 0)
              : 0;
            return (
              <section key={c.id} className="break-inside-avoid">
                <p className="mb-1 border-b border-black pb-0.5 font-bold">
                  {credits.length > 1 && `${n + 1}. `}
                  {vente
                    ? `${translate("عملية بيع")} ${vente.number}`
                    : translate("دين يدوي")} — {dateFr(c.createdAt)}
                  <span className="float-end font-normal">
                    {translate("تاريخ الاستحقاق")} : <b>{dateFr(c.dueDate)}</b> · {st.label}
                  </span>
                </p>
                {lignes.length > 0 && (
                  <table className="mt-2 w-full border-collapse">
                    <thead>
                      <tr className="bg-[#f2f2f2]">
                        <th className={`${bord} px-2 py-1 text-start`}>{translate("المنتج")}</th>
                        <th className={`${bord} w-24 px-2 py-1 text-end`}>{translate("الكمية")}</th>
                        <th className={`${bord} w-32 px-2 py-1 text-end`}>
                          {translate("سعر الوحدة")}
                        </th>
                        <th className={`${bord} w-32 px-2 py-1 text-end`}>{translate("المبلغ")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lignes.map((i) => (
                        <tr key={i.id}>
                          <td className={`${bord} px-2 py-1`}>
                            {translate(L.product.get(i.productId)?.name ?? "")}
                          </td>
                          <td className={`${bord} px-2 py-1 text-end`}>
                            {i.quantity} {translate(L.product.get(i.productId)?.unit ?? "kg")}
                          </td>
                          <td className={`${bord} px-2 py-1 text-end`}>{dt(i.unitPrice)}</td>
                          <td className={`${bord} px-2 py-1 text-end`}>{dt(i.total)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {/* décompte du crédit */}
                <table className="ms-auto mt-2 w-[60%] border-collapse">
                  <tbody>
                    {vente && <Decompte label="مبلغ الشراء" valeur={dt(vente.totalAmount)} />}
                    {vente && payeAchat > 0 && (
                      <Decompte label="مدفوع عند الشراء" valeur={`− ${dt(payeAchat)}`} />
                    )}
                    <Decompte label="مبلغ الدين" valeur={dt(c.totalAmount)} gras />
                    {paiements.map((p) => (
                      <Decompte
                        key={p.id}
                        label={`${translate("سداد")} — ${dateFr(p.paymentDate)} (${methodeLabel(p.paymentMethod)})`}
                        valeur={`− ${dt(p.amount)}`}
                      />
                    ))}
                    <Decompte label="المتبقي للدفع" valeur={dt(c.remainingAmount)} total />
                  </tbody>
                </table>
              </section>
            );
          })}
        </div>
      ) : (
        <table className="mt-5 w-full border-collapse">
          <thead>
            <tr className="bg-[#f2f2f2]">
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
                <th
                  key={h}
                  className={`${bord} px-2 py-1 ${i > 3 && i < 7 ? "text-end" : "text-start"}`}
                >
                  {translate(h)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {credits.map((c) => (
              <tr key={c.id}>
                <td className={`${bord} px-2 py-1`}>
                  {translate(L.client.get(c.clientId)?.name ?? "")}
                </td>
                <td className={`${bord} px-2 py-1`}>
                  {translate(L.market.get(marche(c))?.name ?? "—")}
                </td>
                <td className={`${bord} px-2 py-1`}>
                  {c.saleId ? L.sale.get(c.saleId)?.number : translate("يدوي")}
                </td>
                <td className={`${bord} px-2 py-1`}>{dateFr(c.createdAt)}</td>
                <td className={`${bord} px-2 py-1 text-end`}>{dt(c.totalAmount)}</td>
                <td className={`${bord} px-2 py-1 text-end`}>{dt(c.paidAmount)}</td>
                <td className={`${bord} px-2 py-1 text-end font-bold`}>{dt(c.remainingAmount)}</td>
                <td className={`${bord} px-2 py-1`}>{dateFr(c.dueDate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* récapitulatif général */}
      <table className="ms-auto mt-6 w-[60%] border-collapse">
        <tbody>
          <tr>
            <th colSpan={2} className={`${bord} bg-[#f2f2f2] px-2 py-1 text-center uppercase`}>
              {translate("الملخص")}
            </th>
          </tr>
          <Decompte label="مجموع الديون" valeur={dt(somme("totalAmount"))} cadre />
          <Decompte label="مجموع المدفوع" valeur={dt(totalVerse)} cadre />
          <Decompte label="المتبقي للدفع" valeur={dt(somme("remainingAmount"))} total cadre />
        </tbody>
      </table>

      {/* signatures */}
      <div className="mt-12 grid grid-cols-2 gap-10 text-center text-[11px]">
        <div>
          <p className="mb-14 font-semibold">{translate("إمضاء العميل")}</p>
          <p className="border-t border-black" />
        </div>
        <div>
          <p className="mb-14 font-semibold">{translate("الإمضاء")}</p>
          <p className="border-t border-black" />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Ligne de décompte « libellé | montant » ; `total` = ligne finale encadrée en gras */
function Decompte({
  label,
  valeur,
  gras = false,
  total = false,
  cadre = false,
}: {
  label: string;
  valeur: string;
  gras?: boolean;
  total?: boolean;
  cadre?: boolean;
}) {
  const b = cadre || total ? "border border-black" : "border-b border-[#bfbfbf]";
  return (
    <tr className={total ? "bg-[#f2f2f2] text-[13px] font-bold" : gras ? "font-semibold" : ""}>
      <td className={`${b} px-2 py-1`}>{translate(label)}</td>
      <td className={`${b} w-40 px-2 py-1 text-end tabular-nums`}>{valeur}</td>
    </tr>
  );
}
