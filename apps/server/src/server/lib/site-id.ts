import { SITE_ID_ALPHABET, SITE_ID_LENGTH } from '@altdrop/shared/meta-keys'
import { customAlphabet } from 'nanoid'

// 36^20 ≈ 2^103; collisions are detected by ifGenerationMatch:0 (412) and retried.
export const newSiteId = customAlphabet(SITE_ID_ALPHABET, SITE_ID_LENGTH)
