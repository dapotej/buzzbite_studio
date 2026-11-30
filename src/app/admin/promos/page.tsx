import { listPromos } from "@/lib/promo";
import { PageHead } from "../_parts/PageHead";
import { PromoCodes } from "../_parts/PromoCodes";

export const metadata = { title: "Promo codes" };

/** Promo codes: extra trial days or % off, with how many sign-ups and paying customers each brought. */
export default async function Promos() {
  return (
    <>
      <PageHead title="Promo codes" sub="Extra free-trial days, or a discount on cards and naira. Share as buzzbite.io/?code=CODE." />
      <PromoCodes initial={await listPromos()} />
    </>
  );
}
