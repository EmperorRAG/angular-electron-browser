import {
  afterRenderEffect,
  Component,
  computed,
  type ElementRef,
  inject,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatFormField } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatOption, MatSelect, type MatSelectChange } from '@angular/material/select';
import { PERMISSION_KINDS, type PermissionSetting } from '@oriel/contract';
import type { OriPermissionKind } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { Confirm } from '../../shared/confirm';
import { OpensToChoose } from '../../shared/opens-to-choose';
import { PERMISSION_CHOICES } from '../../shared/permission-choices';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';

/** A permission's name, its icon, and what a site does with it, to finish "… will ask before it can". */
const KINDS: Readonly<Record<OriPermissionKind, { label: string; icon: string; can: string }>> = {
  camera: { label: 'Camera', icon: 'ori:videocam', can: 'use your camera' },
  microphone: { label: 'Microphone', icon: 'ori:mic', can: 'use your microphone' },
  location: { label: 'Location', icon: 'ori:location_on', can: 'know your location' },
  notifications: { label: 'Notifications', icon: 'ori:notifications', can: 'show notifications' },
  clipboard: {
    label: 'Clipboard',
    icon: 'ori:content_paste',
    can: 'see text and images copied to the clipboard',
  },
  'language-model': {
    label: 'On-device AI',
    icon: 'ori:neurology',
    can: 'use the AI model on this computer',
  },
};

interface Grant {
  readonly kind: OriPermissionKind;
  readonly label: string;
  readonly icon: string;
  readonly setting: PermissionSetting;
  /** The id of the row's choice. */
  readonly id: string;
}

interface Site {
  readonly origin: string;
  /** The site as people read it. */
  readonly name: string;
  /** Reached over plain `http:`: said beside the name, so that it is never taken for the secure site. */
  readonly insecure: boolean;
  readonly id: string;
  readonly grants: readonly Grant[];
}

/** What the person has just taken away, and the choice that takes the focus once it is gone from the page. */
interface Leaving {
  /** `null`: every site. */
  readonly origin: string | null;
  /** `null`: the whole site. */
  readonly kind: OriPermissionKind | null;
  readonly next: string | null;
}

const FILE_ORIGIN = 'file://';
const WEB_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:']);

/**
 * A site as people read it, and as the permission prompt named it: its host, with its port when it has one, and
 * never its scheme. An answer is remembered for an origin (a scheme, a host and a port), so two origins must
 * never read as one: `www.` stays, because `https://www.radio.example` has answers of its own, and a site
 * reached over plain `http:` is marked `insecure`. `file://` stands for every file on this computer.
 */
function siteOf(origin: string): Pick<Site, 'name' | 'insecure'> {
  if (origin === FILE_ORIGIN) {
    return { name: 'Local files', insecure: false };
  }
  const url = URL.canParse(origin) ? new URL(origin) : null;
  return url && WEB_PROTOCOLS.has(url.protocol)
    ? { name: url.host, insecure: url.protocol === 'http:' }
    : { name: origin, insecure: false };
}

/**
 * An origin as part of an element's id. An id may hold any character, but one made of letters, digits and "_"
 * alone also works where an id is written into a selector, as Material's test harnesses write it.
 */
function idPart(origin: string): string {
  return origin.replace(/[^a-z0-9]/gi, (char) => `_${char.charCodeAt(0).toString(16)}_`);
}

let nextId = 0;

/**
 * The answers Oriel remembers for sites that asked for a permission: one group for each site, one choice for
 * each answer. The main process owns the answers; this draws them and asks for changes.
 */
@Component({
  selector: 'ori-site-permissions',
  imports: [MatButton, MatFormField, MatIcon, MatOption, MatSelect, OpensToChoose],
  templateUrl: './site-permissions.html',
  styleUrl: './site-permissions.scss',
})
export class SitePermissionList {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly confirm = inject(Confirm);
  private readonly notifier = inject(Notifier);
  private readonly selects = viewChildren(MatSelect);
  private readonly empty = viewChild<ElementRef<HTMLElement>>('empty');

  /** Starts every id in the list: ids are unique in the window, and several tabs can show Settings. */
  protected readonly id = `ori-site-permissions-${nextId++}`;
  protected readonly choices = PERMISSION_CHOICES;

  /** The sites in the main process's order, each with its answers in the order permissions are always listed. */
  protected readonly sites = computed<readonly Site[]>(() =>
    this.state.sitePermissions().map(({ origin, grants }) => {
      const id = `${this.id}-${idPart(origin)}`;
      return {
        origin,
        ...siteOf(origin),
        id,
        grants: PERMISSION_KINDS.flatMap((kind) => {
          const setting = grants[kind];
          return setting ? [{ kind, ...KINDS[kind], setting, id: `${id}-${kind}` }] : [];
        }),
      };
    }),
  );

  private readonly leaving = signal<Leaving | null>(null);

  /**
   * A row or a group that goes away takes the focus with it. Once the main process has dropped it and the page
   * shows that, focus goes to a neighbour, or to the note that says the list is empty.
   */
  private readonly refocus = afterRenderEffect(() => {
    const leaving = this.leaving();
    if (!leaving || this.has(leaving)) {
      return;
    }
    this.leaving.set(null);
    const next = this.selects().find((select) => select.id === leaving.next) ?? this.selects()[0];
    if (next) {
      next.focus();
    } else {
      this.empty()?.nativeElement.focus();
    }
  });

  protected async choose(site: Site, grant: Grant, change: MatSelectChange): Promise<void> {
    const choice = PERMISSION_CHOICES.find((each) => each.value === change.value)?.value;
    if (!choice || choice === grant.setting) {
      return;
    }
    if (choice === 'ask') {
      this.leaving.set({
        origin: site.origin,
        kind: grant.kind,
        next: this.neighbourOf(site, [grant]),
      });
    }
    try {
      await this.bridge.invoke('permissions:set', {
        origin: site.origin,
        permission: grant.kind,
        setting: choice,
      });
    } catch {
      this.leaving.set(null);
      change.source.value = grant.setting;
      this.notifier.show({ message: 'The permission was not changed. Try again.' });
      return;
    }
    if (choice === 'ask') {
      this.notifier.show({
        message: `${site.name} will ask before it can ${KINDS[grant.kind].can}`,
        action: { label: 'Undo', run: () => void this.putBack(site.origin, [grant]) },
      });
    }
  }

  protected async forget(site: Site): Promise<void> {
    this.leaving.set({
      origin: site.origin,
      kind: null,
      next: this.neighbourOf(site, site.grants),
    });
    try {
      await this.bridge.invoke('permissions:clear', { origin: site.origin });
    } catch {
      this.leaving.set(null);
      this.notifier.show({ message: 'The site was not forgotten. Try again.' });
      return;
    }
    this.notifier.show({
      message: `Permissions forgotten for ${site.name}`,
      action: { label: 'Undo', run: () => void this.putBack(site.origin, site.grants) },
    });
  }

  protected async clearData(site: Site): Promise<void> {
    const sure = await this.confirm.ask({
      title: `Clear cookies and site data for ${site.name}?`,
      message:
        'This signs you out of the site and removes what it has stored on this computer. Its permissions stay as they are.',
      confirm: 'Clear',
      destructive: true,
    });
    if (!sure) {
      return;
    }
    try {
      await this.bridge.invoke('site:clear-data', { origin: site.origin });
      this.notifier.show({ message: `Cookies and site data cleared for ${site.name}` });
    } catch {
      this.notifier.show({
        message: `Cookies and site data were not cleared for ${site.name}. Try again.`,
      });
    }
  }

  protected async forgetAll(): Promise<void> {
    const sure = await this.confirm.ask({
      title: 'Forget all permissions?',
      message:
        'Every site listed here goes back to asking before it uses your camera, microphone, location, notifications, clipboard or the AI model on this computer.',
      confirm: 'Forget all',
      destructive: true,
    });
    if (!sure) {
      return;
    }
    this.leaving.set({ origin: null, kind: null, next: null });
    try {
      await this.bridge.invoke('permissions:clear');
    } catch {
      this.leaving.set(null);
      this.notifier.show({ message: 'The permissions were not forgotten. Try again.' });
    }
  }

  /** Undo: gives a site its answers back, as they were. */
  private async putBack(origin: string, grants: readonly Grant[]): Promise<void> {
    try {
      for (const { kind, setting } of grants) {
        await this.bridge.invoke('permissions:set', { origin, permission: kind, setting });
      }
    } catch {
      this.notifier.show({
        message: 'The permissions were not put back. The site will ask again.',
      });
    }
  }

  /** Whether the page still shows what is leaving. */
  private has({ origin, kind }: Leaving): boolean {
    const sites = this.sites();
    if (origin === null) {
      return sites.length > 0;
    }
    const site = sites.find((each) => each.origin === origin);
    return !!site && (kind === null || site.grants.some((grant) => grant.kind === kind));
  }

  /**
   * Where focus goes when these rows of a site leave: the choice after them or else the one before, in the same
   * site while it has one, so that the person is not moved to another site without a reason.
   */
  private neighbourOf(site: Site, rows: readonly Grant[]): string | null {
    const ids = (sites: readonly Site[]): string[] =>
      sites.flatMap((each) => each.grants.map((grant) => grant.id));
    for (const choices of [ids([site]), ids(this.sites())]) {
      const first = choices.indexOf(rows[0]?.id ?? '');
      const neighbour =
        first < 0 ? undefined : (choices[first + rows.length] ?? choices[first - 1]);
      if (neighbour) {
        return neighbour;
      }
    }
    return null;
  }
}
