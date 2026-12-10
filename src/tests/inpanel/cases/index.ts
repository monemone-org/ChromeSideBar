import { TestCase } from '../types';
import { SECTION_A_CASES } from './sectionA';
import { SECTION_B_CASES } from './sectionB';
import { SECTION_C_CASES } from './sectionC';
import { SECTION_D_CASES } from './sectionD';
import { SECTION_E_CASES } from './sectionE';
import { SECTION_F_CASES } from './sectionF';
import { SECTION_P_CASES } from './sectionP';
import { SECTION_T_CASES } from './sectionT';
import { SECTION_U_CASES } from './sectionU';
// Sections V to Z are the unit tests that used to run from their own DEV menu items
import { SECTION_V_CASES } from '../../searchParserTest';
import { SECTION_W_CASES } from '../../closeTabActionTest';
import { SECTION_X_CASES } from '../../deleteBookmarkActionTest';
import { SECTION_Y_CASES } from '../../deletePinnedSiteActionTest';
import { SECTION_Z_CASES } from '../../deleteSpaceActionTest';

export const ALL_CASES: TestCase[] = [
  ...SECTION_A_CASES,
  ...SECTION_B_CASES,
  ...SECTION_C_CASES,
  ...SECTION_D_CASES,
  ...SECTION_E_CASES,
  ...SECTION_F_CASES,
  ...SECTION_P_CASES,
  ...SECTION_T_CASES,
  ...SECTION_U_CASES,
  ...SECTION_V_CASES,
  ...SECTION_W_CASES,
  ...SECTION_X_CASES,
  ...SECTION_Y_CASES,
  ...SECTION_Z_CASES,
];
