// Archetype registry: one builder per archetype, each drawing into a Ctx.

import type { Ctx } from '../context';
import type { Archetype } from '../index';
import { factory } from './factory';
import { gallery } from './gallery';
import { gate } from './gate';
import { house } from './house';
import { kiosk } from './kiosk';
import { library } from './library';
import { observatory } from './observatory';
import { office } from './office';
import { park } from './park';
import { plant } from './plant';
import { postOffice } from './post-office';
import { recordShop } from './record-shop';
import { shop } from './shop';
import { tower } from './tower';
import { workshop } from './workshop';

export const archetypes: Record<Archetype, (ctx: Ctx) => void> = {
  gate,
  tower,
  library,
  workshop,
  'record-shop': recordShop,
  plant,
  office,
  observatory,
  kiosk,
  'post-office': postOffice,
  park,
  factory,
  gallery,
  shop,
  house,
};
