"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Label, Textarea } from "@/components/ui/input";
import { Shortcut } from "@/components/ui/kbd";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Moving an accepted request to a done state (D-159): the submitter gets the
 * "done" email, and the team can add a message to it, e.g. where to find the
 * setting they asked for. Leaving it empty sends the plain email. Switching
 * the email off closes it quietly (D-160).
 */
export function CompleteRequestDialog({
  submitter,
  stateName,
  onConfirm,
  onClose,
}: {
  submitter: string;
  stateName: string;
  onConfirm: (note: string, notify: boolean) => void;
  onClose: () => void;
}) {
  const t = useTranslations("items.completeRequest");
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(true);
  const confirm = () => onConfirm(notify ? note.trim() : "", notify);
  return (
    <Dialog open onOpenChange={(o) => (o ? null : onClose())}>
      <DialogContent
        size="sm"
        closeLabel={t("cancel")}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            confirm();
          }
        }}
        data-testid="complete-request-dialog"
      >
        <DialogHeader>
          <DialogTitle>{t("title", { state: stateName })}</DialogTitle>
          <DialogDescription>
            {notify
              ? t("description", { name: submitter })
              : t("descriptionQuiet", { name: submitter })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <label className="flex items-center justify-between gap-3 text-body">
            <span>{t("notify", { name: submitter })}</span>
            <Switch
              checked={notify}
              onCheckedChange={setNotify}
              data-testid="complete-request-notify"
            />
          </label>
          {notify ? (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="complete-request-note">{t("label")}</Label>
              <Textarea
                id="complete-request-note"
                rows={4}
                maxLength={2000}
                value={note}
                autoFocus
                placeholder={t("placeholder")}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button variant="primary" onClick={confirm} data-testid="complete-request-confirm">
            {!notify ? t("confirmQuiet") : note.trim() ? t("confirmWithNote") : t("confirm")}
            <Shortcut keys="mod+enter" tone="inverted" className="ml-1" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
