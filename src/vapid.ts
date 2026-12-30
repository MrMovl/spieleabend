// Prints a new private key for VAPID_PRIVATE_KEY. Changing the key later means everyone has to turn
// notifications on again.
import { newPrivateKey } from './push.ts'

console.log(newPrivateKey())
