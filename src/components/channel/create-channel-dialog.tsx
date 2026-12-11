import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";

/**
 * Create a channel. A channel carries project context — repo and branch — so
 * agents created into it inherit somewhere to work; the agent's own checkout
 * stays authoritative.
 *
 * Presentational: it hands a plain object back and knows nothing about how it
 * is persisted.
 */
export function CreateChannelDialog({
  open,
  onClose,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (input: { slug: string; repo: string; branch: string; isPrivate: boolean }) => void;
}) {
  const [slug, setSlug] = useState("");
  const [repo, setRepo] = useState("");
  const [branch, setBranch] = useState("main");
  const [isPrivate, setIsPrivate] = useState(false);

  const normalised = slug
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Create a channel</DialogTitle>
          <DialogDescription>
            Channels organise a team and its agents around a piece of work.
          </DialogDescription>
        </DialogHeader>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="create-channel-name">Name</FieldLabel>
            <InputGroup>
              <InputGroupAddon>#</InputGroupAddon>
              <InputGroupInput
                id="create-channel-name"
                value={slug}
                onChange={(e) => setSlug(e.target.value)}
                placeholder="payments-refactor"
              />
            </InputGroup>
            <FieldDescription>lowercase, no spaces · use - to separate words</FieldDescription>
          </Field>
          <Field>
            <FieldLabel htmlFor="create-channel-repo">Repo &amp; branch</FieldLabel>
            <div className="flex items-center gap-2">
              <Input
                id="create-channel-repo"
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="acme/storefront"
              />
              <span className="text-muted-foreground">@</span>
              <Input
                aria-label="Branch"
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="main"
              />
            </div>
          </Field>
          <Field orientation="horizontal">
            <Checkbox
              id="create-channel-private"
              checked={isPrivate}
              onCheckedChange={(checked) => setIsPrivate(checked === true)}
            />
            <FieldLabel htmlFor="create-channel-private" className="font-normal">
              Private — only invited members and agents
            </FieldLabel>
          </Field>
        </FieldGroup>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!normalised}
            onClick={() => {
              onCreate({ slug: normalised, repo: repo.trim(), branch: branch.trim(), isPrivate });
              setSlug("");
            }}
          >
            Create channel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
