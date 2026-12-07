import { autoSend, listProspects } from "@/lib/prospects";
import { PageHead } from "../_parts/PageHead";
import { Prospects } from "../_parts/Prospects";

export const metadata = { title: "Free posts" };

/** Free-post packs: 3 sample posts for practices that asked for them (or that you add), and who signed up. */
export default async function FreePosts() {
  return (
    <>
      <PageHead title="Free posts" sub="Four sample posts (a carousel, a number graphic, a photo post and an explainer) made from a business's website. Check them, send the private link, and see who opens it and signs up. Signing up from the link brings the posts with them." />
      <Prospects initial={await listProspects()} initialAutoSend={await autoSend()} />
    </>
  );
}
