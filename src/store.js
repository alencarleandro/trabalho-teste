import { DatabaseSync } from 'node:sqlite';

export function openStore(path) {
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS services (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
      duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0)
    );
    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY,
      customer_name TEXT NOT NULL,
      customer_contact TEXT NOT NULL,
      service_id INTEGER NOT NULL REFERENCES services (id),
      starts_at INTEGER NOT NULL,
      ends_at INTEGER NOT NULL CHECK (ends_at > starts_at),
      status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled'))
    );
    CREATE INDEX IF NOT EXISTS active_times ON appointments (starts_at, ends_at)
      WHERE status = 'confirmed';
    INSERT OR IGNORE INTO services VALUES
      (1, 'Corte de cabelo', 'Corte e finalização', 4500, 30),
      (2, 'Massagem', 'Sessão de massagem relaxante', 9500, 60),
      (3, 'Manicure', 'Preparação e esmaltação', 3500, 45);
  `);

  const appointmentFields = `id, customer_name AS customerName, customer_contact AS customerContact,
    service_id AS serviceId, starts_at AS startsAt, ends_at AS endsAt, status`;
  const serviceFields = `id, name, description, price_cents AS priceCents, duration_minutes AS durationMinutes`;
  const statements = {
    listServices: db.prepare(`SELECT ${serviceFields} FROM services ORDER BY id`),
    service: db.prepare(`SELECT ${serviceFields} FROM services WHERE id = ?`),
    listAppointments: db.prepare(`SELECT ${appointmentFields} FROM appointments ORDER BY starts_at, id`),
    appointment: db.prepare(`SELECT ${appointmentFields} FROM appointments WHERE id = ?`),
    conflict: db.prepare(`SELECT 1 FROM appointments
      WHERE status = 'confirmed' AND starts_at < ? AND ends_at > ? LIMIT 1`),
    insert: db.prepare(`INSERT INTO appointments
      (customer_name, customer_contact, service_id, starts_at, ends_at, status)
      VALUES (?, ?, ?, ?, ?, 'confirmed')`),
    cancel: db.prepare(`UPDATE appointments SET status = 'cancelled' WHERE id = ?`)
  };
  return { db, statements };
}

export function transaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
