"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { setRecipientFilterAction } from "@/server/actions/mail";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { mailKeys } from "./data";
import type { MailboxAdmin } from "./types";

type Mode = MailboxAdmin["recipientFilter"]["mode"];

/** "it@vtk.be, helpdesk@vtk.be" or one per line → lowercased, without duplicates. */
const parse = (text: string) => [
  ...new Set(
    text
      .split(/[\s,;]+/)
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean),
  ),
];
const looksLikeEmail = (a: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a);

/**
 * Settings → a mailbox → Incoming mail (D-148): everything, only mail sent to
 * some addresses, or everything except mail sent to some addresses.
 */
export function RecipientFilter({ ws, mailbox }: { ws: string; mailbox: MailboxAdmin }) {
  const t = useTranslations("mailboxes.recipients");
  const qc = useQueryClient();
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(mailbox.recipientFilter.mode);
  const [text, setText] = useState(mailbox.recipientFilter.addresses.join(", "));
  const [applyToOpen, setApplyToOpen] = useState(true);
  const [busy, setBusy] = useState(false);

  const addresses = parse(text);
  const invalid = addresses.filter((a) => !looksLikeEmail(a));
  const filtering = mode !== "ALL";
  const ready = !filtering || (addresses.length > 0 && invalid.length === 0);
  // The mailbox's own addresses, as one-click suggestions.
  const known = [mailbox.emailAddress.toLowerCase(), ...mailbox.aliases].filter(
    (a, i, all) => all.indexOf(a) === i && !addresses.includes(a),
  );

  const save = async () => {
    setBusy(true);
    const res = await setRecipientFilterAction(ws, {
      mailboxId: mailbox.id,
      mode,
      addresses: filtering ? addresses : [],
      applyToOpen: filtering && applyToOpen,
    });
    setBusy(false);
    if (!res.ok) {
      toast.error(res.error === "invalid_input" ? t("invalid") : t("error"));
      return;
    }
    toast.success(
      filtering && applyToOpen ? t("savedWithCount", { count: res.data.ignored }) : t("saved"),
    );
    if (res.data.mode === "ALL") setText("");
    void qc.invalidateQueries({ queryKey: mailKeys.all(ws) });
    router.refresh();
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void save();
      }}
      data-testid="recipient-filter"
    >
      <SegmentedControl
        label={t("mode")}
        value={mode}
        onValueChange={(v) => setMode(v as Mode)}
        className="self-start"
      >
        <SegmentedControlItem value="ALL" data-testid="recipient-filter-all">
          {t("modeALL")}
        </SegmentedControlItem>
        <SegmentedControlItem value="ONLY" data-testid="recipient-filter-only">
          {t("modeONLY")}
        </SegmentedControlItem>
        <SegmentedControlItem value="EXCEPT" data-testid="recipient-filter-except">
          {t("modeEXCEPT")}
        </SegmentedControlItem>
      </SegmentedControl>
      <p className="text-small text-fg-muted">{t(`hint${mode}`)}</p>

      {filtering ? (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="text-small font-medium text-fg-secondary">
              {mode === "ONLY" ? t("addressesONLY") : t("addressesEXCEPT")}
            </span>
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={mode === "ONLY" ? t("placeholderONLY") : t("placeholderEXCEPT")}
              aria-invalid={invalid.length > 0 || undefined}
              data-testid="recipient-filter-addresses"
            />
            {invalid.length ? (
              <span className="text-small text-danger-text">
                {t("notAnAddress", { address: invalid[0] ?? "" })}
              </span>
            ) : (
              <span className="text-small text-fg-muted">{t("addressesHint")}</span>
            )}
          </label>
          {mode === "ONLY" && known.length ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-small text-fg-muted">{t("suggest")}</span>
              {known.map((a) => (
                <Button
                  key={a}
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => setText([...addresses, a].join(", "))}
                >
                  <Plus />
                  {a}
                </Button>
              ))}
            </div>
          ) : null}
          <label className="inline-flex items-center gap-2 self-start text-small text-fg-secondary">
            <Checkbox
              checked={applyToOpen}
              onCheckedChange={(v) => setApplyToOpen(v === true)}
              data-testid="recipient-filter-apply"
            />
            {t("applyToOpen")}
          </label>
        </>
      ) : null}

      <Button
        type="submit"
        variant="primary"
        className="self-start"
        loading={busy}
        disabled={!ready}
        data-testid="recipient-filter-save"
      >
        {t("save")}
      </Button>
    </form>
  );
}
