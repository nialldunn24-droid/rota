"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { PendingButton } from "@/components/consumer/pending-button";
import { approveOneOff } from "../actions";

/** The approved "explicit approval" bottom sheet: nothing is booked or charged until the customer presses Approve. */
export function ApproveSheet(props: {
  propertyId: string; productId: string; campaignId?: string | null; name: string; priceLabel: string; where: string; when: string;
  charged: string; detail: string; approvalText: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="lg" className="w-full md:w-auto" onClick={() => setOpen(true)}>Review and approve</Button>
      <Modal open={open} onOpenChange={setOpen} title="Approve this one-off?">
        <form action={approveOneOff} className="flex flex-col gap-5">
          <input type="hidden" name="propertyId" value={props.propertyId} />
          <input type="hidden" name="productId" value={props.productId} />
          {props.campaignId ? <input type="hidden" name="campaignId" value={props.campaignId} /> : null}
          <input type="hidden" name="approvalText" value={props.approvalText} />
          <dl className="divide-y divide-line rounded-[16px] border border-line">
            {[[props.name, props.priceLabel], ["Where", props.where], ["When", props.when], ["Charged", props.charged]].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 px-4 py-3"><dt className="text-muted">{k}</dt><dd className="text-right font-semibold">{v}</dd></div>
            ))}
          </dl>
          <p className="text-[15px]">{props.detail}</p>
          <PendingButton size="lg" pendingText="Approving…">Approve {props.priceLabel}</PendingButton>
          <Button type="button" variant="ghost" size="lg" onClick={() => setOpen(false)}>Not now</Button>
        </form>
      </Modal>
    </>
  );
}
