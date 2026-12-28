/**
 * Pictures of passports that travellers may add to a booking. Encrypted like the rest of their details, tied to one
 * traveller of one booking, readable by managers only (every view is audited) and erased together with those details.
 */
import { bookingEvent, CheckoutError, type BookingRow } from './booking';
import type { AppContext } from './platform';
import { now } from './repo';
import { decryptBytes, encryptBytes, shortId } from './security';

/** A row in the database can hold 2 MB; the browser makes pictures smaller than this before sending them. */
export const MAX_PICTURE_BYTES = 1_200_000;
/** Pictures of all bookings together: a flood of uploads cannot fill the disk. */
const MAX_ALL_BYTES = 400_000_000;
const UPLOAD_HOURS = 24;

const aad = (bookingId: string, passenger: number) => `booking-file:${bookingId}:${passenger}:passport`;

/** Only JPEG is taken: the website turns every picture into one, which also removes where and when it was taken. */
const isJpeg = (b: Uint8Array) => b.length > 1000 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

export async function savePassport(app: AppContext, b: BookingRow, passenger: number, picture: Uint8Array): Promise<void> {
  if (b.category !== 'flights' || passenger >= b.passenger_count || !b.passengers_enc) throw new CheckoutError('This booking takes no passport picture', 400, 'not_wanted');
  if (['failed', 'expired', 'cancelled'].includes(b.status) || now() - b.created_at > UPLOAD_HOURS * 3600_000) throw new CheckoutError('Pictures can no longer be added to this booking', 409, 'closed');
  if (picture.length > MAX_PICTURE_BYTES) throw new CheckoutError('This picture is too large', 422, 'too_large');
  if (!isJpeg(picture)) throw new CheckoutError('This is not a JPEG picture', 422, 'not_a_picture');
  const used = (await app.db.first<{ n: number | null }>('SELECT SUM(bytes) AS n FROM booking_files'))?.n ?? 0;
  if (used + picture.length > MAX_ALL_BYTES) throw new CheckoutError('Pictures cannot be saved right now', 503, 'full');
  const data = await encryptBytes(picture, app.env.ENCRYPTION_KEY, aad(b.id, passenger));
  await app.db.run(`INSERT INTO booking_files(id,booking_id,passenger,kind,bytes,created_at,data_enc) VALUES(?,?,?,'passport',?,?,?)
    ON CONFLICT(booking_id,passenger,kind) DO UPDATE SET bytes=excluded.bytes, created_at=excluded.created_at, data_enc=excluded.data_enc`, shortId('bf'), b.id, passenger, picture.length, now(), data);
  await bookingEvent(app, b.id, 'customer', 'note', `Passport picture of passenger ${passenger + 1} received`);
}

/** Which travellers of a booking (by position) added a picture. */
export async function passportsOf(app: AppContext, bookingId: string): Promise<number[]> {
  return (await app.db.all<{ passenger: number }>("SELECT passenger FROM booking_files WHERE booking_id=? AND kind='passport' ORDER BY passenger", bookingId)).map((x) => x.passenger);
}

export async function readPassport(app: AppContext, bookingId: string, passenger: number): Promise<Uint8Array | null> {
  const r = await app.db.first<{ data_enc: string }>("SELECT data_enc FROM booking_files WHERE booking_id=? AND passenger=? AND kind='passport'", bookingId, passenger);
  return r ? decryptBytes(r.data_enc, app.env.ENCRYPTION_KEY, aad(bookingId, passenger)) : null;
}
