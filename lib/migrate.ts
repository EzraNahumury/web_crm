// Auto-migration runner. SQL statements are embedded as string literals so
// the migrations always run in production regardless of whether the
// `database/migrations/` folder ships with the build.

import pool from './db';
import { LINE_JAHIT_SEED_2026_SQL } from './seed-line-jahit-2026';

let migrationsPromise: Promise<void> | null = null;

// Per-migration diagnostic capture. Populated on every migrate pass so
// /api/admin/run-migrations can surface why a specific migration was
// skipped without needing to tail server logs.
export interface MigrationReport {
  name: string;
  status: 'applied' | 'skipped-applied' | 'failed';
  errors: string[];
}
let lastReport: MigrationReport[] = [];

export function getLastMigrationReport(): MigrationReport[] {
  return lastReport;
}

export function runMigrationsOnce(): Promise<void> {
  if (!migrationsPromise) {
    migrationsPromise = runMigrations().catch(err => {
      migrationsPromise = null;
      throw err;
    });
  }
  return migrationsPromise;
}

// Force a fresh migration pass even if the singleton has already
// resolved. Necessary when new migrations were added to the code but
// the Node server hasn't restarted yet — /api/admin/run-migrations
// calls this so hitting the endpoint always picks up pending SQL.
export async function runMigrationsForce(): Promise<void> {
  migrationsPromise = null;
  return runMigrationsOnce();
}

type Migration = { name: string; up: string[] };

// New migrations: append at the bottom. Each entry's `up` is an array of
// SQL statements (no trailing `;`). Filename-style names are arbitrary —
// the runner keys on `name` in the `_migrations` tracking table.
const MIGRATIONS: Migration[] = [
  {
    name: '002_wo_spesifikasi_paket',
    up: [
      "ALTER TABLE `wo_spesifikasi` ADD COLUMN `paket` VARCHAR(100) NULL AFTER `nama_spesifikasi`",
    ],
  },
  {
    name: '003_work_orders_tracking_hash',
    up: [
      "ALTER TABLE `work_orders` ADD COLUMN `tracking_hash` VARCHAR(64) NULL UNIQUE AFTER `no_wo`",
      "UPDATE `work_orders` SET `tracking_hash` = SHA2(`no_wo`, 256) WHERE `tracking_hash` IS NULL",
      "UPDATE `orders` o JOIN `work_orders` w ON w.order_id = o.id SET o.tracking_link = CONCAT('/tracking/', w.tracking_hash) WHERE w.tracking_hash IS NOT NULL AND o.tracking_link IS NOT NULL AND o.tracking_link LIKE '/tracking/%'",
    ],
  },
  {
    name: '004_wo_spesifikasi_imported_file',
    up: [
      "ALTER TABLE `wo_spesifikasi` ADD COLUMN `imported_file` LONGTEXT NULL",
      "ALTER TABLE `wo_spesifikasi` ADD COLUMN `imported_file_name` VARCHAR(255) NULL",
    ],
  },
  {
    name: '005_wo_spesifikasi_imported_file_pages',
    up: [
      "ALTER TABLE `wo_spesifikasi` ADD COLUMN `imported_file_pages` TEXT NULL",
    ],
  },
  {
    name: '006_wo_section_imports',
    up: [
      `CREATE TABLE IF NOT EXISTS \`wo_section_imports\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`work_order_id\` INT UNSIGNED NOT NULL,
        \`section\` VARCHAR(20) NOT NULL,
        \`imported_file\` VARCHAR(500) NULL,
        \`imported_file_name\` VARCHAR(255) NULL,
        \`imported_file_pages\` TEXT NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uniq_wo_section\` (\`work_order_id\`, \`section\`),
        KEY \`fk_si_wo\` (\`work_order_id\`),
        CONSTRAINT \`fk_si_wo\` FOREIGN KEY (\`work_order_id\`) REFERENCES \`work_orders\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    name: '007_work_orders_master_import',
    up: [
      "ALTER TABLE `work_orders` ADD COLUMN `master_import_file` VARCHAR(500) NULL",
      "ALTER TABLE `work_orders` ADD COLUMN `master_import_file_name` VARCHAR(255) NULL",
    ],
  },
  {
    name: '008_settings_admin_whatsapp',
    up: [
      // Seed admin/CS WhatsApp number for the tracking page "Hubungi via WhatsApp"
      // button. INSERT IGNORE so a later manual edit to the settings row is
      // respected (subsequent deploys won't overwrite it).
      "INSERT IGNORE INTO `settings` (`key_name`, `value`) VALUES ('admin_whatsapp', '089526216529')",
    ],
  },
  {
    name: '009_orders_pilihan_paket',
    up: [
      // Service tier picked at order creation: Reguler, Express, or Prioritas.
      // Nullable so existing rows stay valid; the form now requires it for new orders.
      "ALTER TABLE `orders` ADD COLUMN `pilihan_paket` VARCHAR(20) NULL AFTER `nama_tim`",
    ],
  },
  {
    name: '010_monitoring_produksi',
    up: [
      // Tracks each order's position through the monitoring boards:
      // proofing → perbanyak → print-fedar → print-grando → history.
      // One row per order (UNIQUE order_id). `keterangan` holds the proofing
      // dropdown value ("Belum ACC" / "Revisi Proofing"). `completed_at` is set
      // when the row is checked off the last board and lands in history.
      `CREATE TABLE IF NOT EXISTS \`monitoring_produksi\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`order_id\` INT UNSIGNED NOT NULL,
        \`board\` VARCHAR(20) NOT NULL DEFAULT 'proofing',
        \`keterangan\` VARCHAR(30) NULL DEFAULT 'Belum ACC',
        \`completed_at\` TIMESTAMP NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uniq_mp_order\` (\`order_id\`),
        KEY \`fk_mp_order\` (\`order_id\`),
        CONSTRAINT \`fk_mp_order\` FOREIGN KEY (\`order_id\`) REFERENCES \`orders\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    name: '011_orders_deadline_lock',
    up: [
      // Manual "deadline lock" set by CS when the customer picks the Prioritas
      // service tier. For Reguler and Express the deadline is computed on the
      // fly from tanggal_acc_proofing + N business days, so we don't store it.
      "ALTER TABLE `orders` ADD COLUMN `deadline_lock` DATE NULL AFTER `estimasi_deadline`",
    ],
  },
  {
    name: '012_libur_nasional',
    up: [
      // Working-day calculator skips both Sunday and rows in this table.
      // Seed the fixed-date national holidays; lunar holidays (Idul Fitri,
      // Idul Adha, Imlek, Nyepi, Waisak, Maulid, Isra Mikraj) shift each year
      // and admin inserts those manually as needed:
      //   INSERT INTO libur_nasional (tanggal, nama) VALUES ('YYYY-MM-DD', 'Nama Hari');
      `CREATE TABLE IF NOT EXISTS \`libur_nasional\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`tanggal\` DATE NOT NULL,
        \`nama\` VARCHAR(200) NOT NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uq_libur_tanggal\` (\`tanggal\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2025-01-01', 'Tahun Baru Masehi')",
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2025-05-01', 'Hari Buruh Internasional')",
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2025-06-01', 'Hari Lahir Pancasila')",
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2025-08-17', 'Hari Kemerdekaan RI')",
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2025-12-25', 'Hari Natal')",
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2026-01-01', 'Tahun Baru Masehi')",
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2026-05-01', 'Hari Buruh Internasional')",
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2026-06-01', 'Hari Lahir Pancasila')",
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2026-08-17', 'Hari Kemerdekaan RI')",
      "INSERT IGNORE INTO `libur_nasional` (`tanggal`, `nama`) VALUES ('2026-12-25', 'Hari Natal')",
    ],
  },
  {
    name: '013_crm_finishing',
    up: [
      // Per-order finishing status for the CRM Finishing weekly board.
      // Rows are lazy-created only when CS edits keterangan or checks the
      // order off. completed_at = NOW when the checkbox is checked; NULL
      // otherwise (so the row can be un-checked from History back to the
      // board).
      `CREATE TABLE IF NOT EXISTS \`crm_finishing\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`order_id\` INT UNSIGNED NOT NULL,
        \`keterangan\` VARCHAR(200) NULL,
        \`completed_at\` TIMESTAMP NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`updated_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        UNIQUE KEY \`uniq_cf_order\` (\`order_id\`),
        KEY \`idx_cf_completed\` (\`completed_at\`),
        CONSTRAINT \`fk_cf_order\` FOREIGN KEY (\`order_id\`) REFERENCES \`orders\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    name: '014_monitoring_produksi_multi_board',
    up: [
      // From Perbanyak, an order can fan out to BOTH Print Fedar and Print
      // Grando (or just one). Switch the UNIQUE constraint from single-board
      // per order to composite (order_id, board) so the same order can hold
      // multiple in-flight rows across boards.
      "ALTER TABLE `monitoring_produksi` DROP INDEX `uniq_mp_order`",
      "ALTER TABLE `monitoring_produksi` ADD UNIQUE KEY `uniq_mp_order_board` (`order_id`, `board`)",
    ],
  },
  {
    name: '015_order_payments',
    up: [
      // Detailed payment rows per order — captures bank + method for each
      // payment plus supports multiple DP Produksi entries. The scalar
      // columns on orders (nominal_order / dp_desain / dp_produksi) are
      // kept as summed totals for backward compat.
      // tipe: 'nominal_order' | 'dp_desain' | 'dp_produksi'
      // method: 'TF' | 'QRIS' | 'DLL' (method_other used when method='DLL')
      `CREATE TABLE IF NOT EXISTS \`order_payments\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`order_id\` INT UNSIGNED NOT NULL,
        \`tipe\` VARCHAR(30) NOT NULL,
        \`amount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
        \`bank_name\` VARCHAR(50) NULL,
        \`method\` VARCHAR(20) NULL,
        \`method_other\` VARCHAR(100) NULL,
        \`urutan\` INT NOT NULL DEFAULT 1,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`idx_op_order\` (\`order_id\`),
        CONSTRAINT \`fk_op_order\` FOREIGN KEY (\`order_id\`) REFERENCES \`orders\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    // Restructure production_stages to the new flow. Adds 3 stages
    // (Waiting List, Approval WO, QC Final dan Packing), retires QC Cutting
    // via an active flag, and renumbers urutan to the new order.
    //
    // Idempotent: statements shift existing urutan +1000 before assigning
    // final values, and new-stage inserts use NOT EXISTS so re-runs are
    // no-ops. Runs even if the migration table thinks it's applied
    // (only the trailing UPDATEs would repeat, all safe).
    name: '016_production_stages_v2',
    up: [
      "ALTER TABLE `production_stages` ADD COLUMN `active` TINYINT(1) NOT NULL DEFAULT 1",
      "UPDATE `production_stages` SET `urutan` = `urutan` + 1000 WHERE `urutan` < 1000",
      "INSERT INTO `production_stages` (`nama`, `urutan`, `active`) SELECT 'Waiting List', 100, 1 WHERE NOT EXISTS (SELECT 1 FROM (SELECT * FROM `production_stages`) p WHERE p.`nama` = 'Waiting List')",
      "INSERT INTO `production_stages` (`nama`, `urutan`, `active`) SELECT 'Approval WO', 101, 1 WHERE NOT EXISTS (SELECT 1 FROM (SELECT * FROM `production_stages`) p WHERE p.`nama` = 'Approval WO')",
      "INSERT INTO `production_stages` (`nama`, `urutan`, `active`) SELECT 'QC Final dan Packing', 102, 1 WHERE NOT EXISTS (SELECT 1 FROM (SELECT * FROM `production_stages`) p WHERE p.`nama` = 'QC Final dan Packing')",
      "UPDATE `production_stages` SET `urutan` = 1 WHERE `nama` = 'Waiting List'",
      "UPDATE `production_stages` SET `urutan` = 2 WHERE `nama` = 'Approval Design'",
      "UPDATE `production_stages` SET `urutan` = 3 WHERE `nama` = 'Approval Pattern'",
      "UPDATE `production_stages` SET `urutan` = 4 WHERE `nama` = 'Proofing'",
      "UPDATE `production_stages` SET `urutan` = 5 WHERE `nama` = 'Approval WO'",
      "UPDATE `production_stages` SET `urutan` = 6 WHERE `nama` = 'Printing Layout'",
      "UPDATE `production_stages` SET `urutan` = 7 WHERE `nama` = 'Approval Layout'",
      "UPDATE `production_stages` SET `urutan` = 8 WHERE `nama` = 'Printing Process'",
      "UPDATE `production_stages` SET `urutan` = 9 WHERE `nama` = 'Sublim Press'",
      "UPDATE `production_stages` SET `urutan` = 10 WHERE `nama` = 'Fabric Cutting'",
      "UPDATE `production_stages` SET `urutan` = 11 WHERE `nama` = 'QC Panel Process'",
      "UPDATE `production_stages` SET `urutan` = 12 WHERE `nama` = 'Sewing'",
      "UPDATE `production_stages` SET `urutan` = 13 WHERE `nama` = 'QC Jersey'",
      "UPDATE `production_stages` SET `urutan` = 14 WHERE `nama` = 'Steam Jersey'",
      "UPDATE `production_stages` SET `urutan` = 15 WHERE `nama` = 'Finishing'",
      "UPDATE `production_stages` SET `urutan` = 16 WHERE `nama` = 'QC Final dan Packing'",
      "UPDATE `production_stages` SET `urutan` = 17 WHERE `nama` = 'Shipment'",
      // Rescue any in-flight WOs sitting at QC Cutting before we retire it.
      // Everything else follows the same before/after mapping (id doesn't
      // change), but a WO whose current stage is QC Cutting would have no
      // visible tab after deactivation, so bump it forward to Sewing.
      "UPDATE `work_orders` w JOIN `production_stages` qc ON qc.nama = 'QC Cutting' JOIN `production_stages` sw ON sw.nama = 'Sewing' SET w.`current_stage_id` = sw.`id` WHERE w.`current_stage_id` = qc.`id`",
      // Mark any active QC Cutting progress rows as done so the flow moves on.
      "UPDATE `wo_progress` wp JOIN `production_stages` qc ON qc.nama = 'QC Cutting' SET wp.`status` = 'SELESAI', wp.`completed_at` = IFNULL(wp.`completed_at`, NOW()) WHERE wp.`stage_id` = qc.`id` AND wp.`status` IN ('TERSEDIA','SEDANG')",
      // Open Sewing for any WO whose QC Cutting was just closed above.
      "UPDATE `wo_progress` wp JOIN `production_stages` sw ON sw.nama = 'Sewing' JOIN `wo_progress` qcp ON qcp.work_order_id = wp.work_order_id JOIN `production_stages` qc ON qc.id = qcp.stage_id AND qc.nama = 'QC Cutting' SET wp.`status` = 'TERSEDIA' WHERE wp.`stage_id` = sw.`id` AND wp.`status` = 'BELUM' AND qcp.`status` = 'SELESAI'",
      "UPDATE `production_stages` SET `urutan` = 999, `active` = 0 WHERE `nama` = 'QC Cutting'",
    ],
  },
  {
    // wo_confirmed = 1 means the Work Order has been detailed via the
    // Work Orders menu (Konfirmasi WO). Existing WOs default to 1 so
    // legacy data isn't gated by the new Proofing → Approval WO check.
    // Newly auto-created WOs from order save start at 0.
    name: '017_wo_confirmed',
    up: [
      "ALTER TABLE `work_orders` ADD COLUMN `wo_confirmed` TINYINT(1) NOT NULL DEFAULT 1",
    ],
  },
  {
    // Reject records raised from QC Panel Process or Sewing. `tipe` is
    // 'WITH_BAHAN' (needs gudang to prep replacement material) or
    // 'WITHOUT_BAHAN' (rework in-place). `bahan_request` is a JSON
    // payload for the with-bahan case; the gudang UI comes later.
    name: '018_stage_rejects',
    up: [
      `CREATE TABLE IF NOT EXISTS \`stage_rejects\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`work_order_id\` INT UNSIGNED NOT NULL,
        \`stage_id\` INT UNSIGNED NOT NULL,
        \`tipe\` VARCHAR(30) NOT NULL,
        \`keterangan\` TEXT NOT NULL,
        \`bahan_request\` TEXT NULL,
        \`status\` VARCHAR(30) NOT NULL DEFAULT 'PENDING',
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`resolved_at\` TIMESTAMP NULL,
        PRIMARY KEY (\`id\`),
        KEY \`idx_sr_wo\` (\`work_order_id\`),
        KEY \`idx_sr_stage\` (\`stage_id\`),
        CONSTRAINT \`fk_sr_wo\` FOREIGN KEY (\`work_order_id\`) REFERENCES \`work_orders\` (\`id\`) ON DELETE CASCADE,
        CONSTRAINT \`fk_sr_stage\` FOREIGN KEY (\`stage_id\`) REFERENCES \`production_stages\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    // stage_reject_items: one row per line of the Form Permintaan Gudang.
    // The predefined items (FULL BODY..TAFETA SLIP PRO plus sizes) are
    // rendered client-side from a constants list so the schema stays
    // agnostic — the user fills bahan/warna/kuantitas per row and only
    // rows with content are persisted.
    name: '019_stage_reject_items',
    up: [
      `CREATE TABLE IF NOT EXISTS \`stage_reject_items\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`reject_id\` INT UNSIGNED NOT NULL,
        \`urutan\` INT NOT NULL DEFAULT 1,
        \`item\` VARCHAR(120) NOT NULL,
        \`bahan\` VARCHAR(200) NULL,
        \`warna\` VARCHAR(100) NULL,
        \`kuantitas\` VARCHAR(100) NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`idx_sri_reject\` (\`reject_id\`),
        CONSTRAINT \`fk_sri_reject\` FOREIGN KEY (\`reject_id\`) REFERENCES \`stage_rejects\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    // Gudang approval trail on stage_rejects. On approve, the produksi
    // gate is released. On reject, gudang leaves notes and produksi is
    // notified to handle the request without new material.
    name: '020_stage_rejects_gudang',
    up: [
      "ALTER TABLE `stage_rejects` ADD COLUMN `gudang_approved_by` VARCHAR(100) NULL",
      "ALTER TABLE `stage_rejects` ADD COLUMN `gudang_approved_at` TIMESTAMP NULL",
      "ALTER TABLE `stage_rejects` ADD COLUMN `gudang_notes` TEXT NULL",
    ],
  },
  {
    // Bukti transfer per payment entry, stored as a base64 data URI so
    // the whole payload sits in the row (same pattern used by
    // wo_spesifikasi.imported_file). Nullable — legacy payments
    // captured before this migration have no attachment.
    //
    // Adding it to order_payments (not orders) means each payment
    // stripe — Nominal Order, DP Desain, DP Produksi #N — carries its
    // own bukti TF, which matches the multi-DP world introduced by
    // migration 015.
    name: '021_order_payments_bukti_tf',
    up: [
      "ALTER TABLE `order_payments` ADD COLUMN `bukti_tf` LONGTEXT NULL",
      "ALTER TABLE `order_payments` ADD COLUMN `bukti_tf_name` VARCHAR(255) NULL",
    ],
  },
  {
    // Pembayaran AYRES invoice fields:
    // - order_items.harga: per-line unit price (image shows 4 line items
    //   with independent Rp prices, needed to compute TOTAL PEMBELIAN)
    // - orders.ekspedisi_{nama,kg,biaya}: the invoice's shipping row
    // - order_payments.{tanggal,tunai,trf}: the DP schedule expresses
    //   both Tunai and TRF columns; keep amount as the row total for
    //   backwards compatibility
    name: '022_pembayaran_ayres',
    up: [
      "ALTER TABLE `order_items` ADD COLUMN `harga` DECIMAL(15,2) NULL",
      "ALTER TABLE `orders` ADD COLUMN `ekspedisi_nama` VARCHAR(150) NULL",
      "ALTER TABLE `orders` ADD COLUMN `ekspedisi_kg` DECIMAL(10,2) NULL",
      "ALTER TABLE `orders` ADD COLUMN `ekspedisi_biaya` DECIMAL(15,2) NULL",
      "ALTER TABLE `order_payments` ADD COLUMN `tanggal` DATE NULL",
      "ALTER TABLE `order_payments` ADD COLUMN `tunai` DECIMAL(15,2) NULL",
      "ALTER TABLE `order_payments` ADD COLUMN `trf` DECIMAL(15,2) NULL",
    ],
  },
  {
    // Marks which team originated the order. CS_SELLING = created via
    // /cs-selling drawer; CS_ORDER = existing behaviour (create drawer
    // on /orders or auto-created placeholder from the old flow).
    // Legacy rows default to CS_ORDER so the CS Selling menu only lists
    // orders that team actually created; CS Order stays exhaustive.
    name: '023_orders_created_via',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `created_via` VARCHAR(30) NOT NULL DEFAULT 'CS_ORDER'",
    ],
  },
  {
    // orders.status was originally an ENUM('PENDING','CONFIRMED','IN_PROGRESS',
    // 'DONE','CANCELLED'). Inserting a value outside that set (e.g.
    // 'SELLING' for CS Selling handoffs) silently gets coerced to the
    // default 'PENDING' on non-strict MySQL — so CS Selling saves that
    // *looked* successful were being stashed as PENDING, hidden from
    // CS Selling and prematurely visible in CS Order.
    //
    // Widen to VARCHAR(30) so any status string round-trips as written.
    // Existing rows keep their values (ENUM → VARCHAR is a lossless
    // conversion for the already-legal values).
    name: '024_orders_status_varchar',
    up: [
      "ALTER TABLE `orders` MODIFY COLUMN `status` VARCHAR(30) NOT NULL DEFAULT 'PENDING'",
    ],
  },
  {
    // Recovery / safety net for order_payments. In one production
    // environment the _migrations tracking table listed 015 as applied
    // but the actual `order_payments` table had disappeared (most likely
    // a partial DB restore that skipped that table). Because the runner
    // trusts the tracking table it wouldn't re-run 015, so subsequent
    // migrations (021 + 022) failed with "Table ... doesn't exist" and
    // CS Selling / Pembayaran couldn't persist DP data.
    //
    // This CREATE TABLE IF NOT EXISTS is idempotent — no-op when the
    // table exists, restores it when it doesn't. It bundles every
    // column that 015 + 021 + 022 would have added so the schema is
    // fully caught up in a single pass. 021 + 022 then re-run and
    // ADD COLUMN throws Duplicate column, which is a benign error and
    // still marks the migration applied.
    name: '026_order_payments_recreate',
    up: [
      `CREATE TABLE IF NOT EXISTS \`order_payments\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`order_id\` INT UNSIGNED NOT NULL,
        \`tipe\` VARCHAR(30) NOT NULL,
        \`amount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
        \`bank_name\` VARCHAR(50) NULL,
        \`method\` VARCHAR(20) NULL,
        \`method_other\` VARCHAR(100) NULL,
        \`urutan\` INT NOT NULL DEFAULT 1,
        \`bukti_tf\` LONGTEXT NULL,
        \`bukti_tf_name\` VARCHAR(255) NULL,
        \`tanggal\` DATE NULL,
        \`tunai\` DECIMAL(15,2) NULL,
        \`trf\` DECIMAL(15,2) NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`idx_op_order\` (\`order_id\`),
        CONSTRAINT \`fk_op_order\` FOREIGN KEY (\`order_id\`) REFERENCES \`orders\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    // Same recovery pattern for stage_rejects + stage_reject_items —
    // if 018/019 marked applied but the tables are gone, this brings
    // them back with every column present.
    name: '027_stage_rejects_recreate',
    up: [
      `CREATE TABLE IF NOT EXISTS \`stage_rejects\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`work_order_id\` INT UNSIGNED NOT NULL,
        \`stage_id\` INT UNSIGNED NOT NULL,
        \`tipe\` VARCHAR(30) NOT NULL,
        \`keterangan\` TEXT NOT NULL,
        \`bahan_request\` TEXT NULL,
        \`status\` VARCHAR(30) NOT NULL DEFAULT 'PENDING',
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        \`resolved_at\` TIMESTAMP NULL,
        \`gudang_approved_by\` VARCHAR(100) NULL,
        \`gudang_approved_at\` TIMESTAMP NULL,
        \`gudang_notes\` TEXT NULL,
        PRIMARY KEY (\`id\`),
        KEY \`idx_sr_wo\` (\`work_order_id\`),
        KEY \`idx_sr_stage\` (\`stage_id\`),
        CONSTRAINT \`fk_sr_wo\` FOREIGN KEY (\`work_order_id\`) REFERENCES \`work_orders\` (\`id\`) ON DELETE CASCADE,
        CONSTRAINT \`fk_sr_stage\` FOREIGN KEY (\`stage_id\`) REFERENCES \`production_stages\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
      `CREATE TABLE IF NOT EXISTS \`stage_reject_items\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`reject_id\` INT UNSIGNED NOT NULL,
        \`urutan\` INT NOT NULL DEFAULT 1,
        \`item\` VARCHAR(120) NOT NULL,
        \`bahan\` VARCHAR(200) NULL,
        \`warna\` VARCHAR(100) NULL,
        \`kuantitas\` VARCHAR(100) NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`idx_sri_reject\` (\`reject_id\`),
        CONSTRAINT \`fk_sri_reject\` FOREIGN KEY (\`reject_id\`) REFERENCES \`stage_rejects\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    // Second recovery attempt for order_payments. Migration 026 was
    // getting marked applied but the table still wasn't materialising —
    // the most likely culprit is a name collision on the FK constraint
    // (`fk_op_order` had been registered in an earlier lifetime of the
    // DB and its metadata lingered even after the underlying table was
    // dropped, so a fresh CREATE TABLE reintroducing the same
    // constraint name silently returned a benign-matching error).
    //
    // This variant omits the CONSTRAINT name entirely — MySQL then
    // auto-generates a guaranteed-unique one. No FK is dropped, and we
    // fall back to a plain INDEX + a schema-level FK check via ON
    // DELETE CASCADE inline (still catches orphan rows at the DB level
    // when possible; if MySQL refuses that too we drop the FK entirely
    // in the fallback).
    name: '028_order_payments_recreate_v2',
    up: [
      // Recreate with no named CONSTRAINT so any residual FK name is not
      // an issue. Same columns as before.
      `CREATE TABLE IF NOT EXISTS \`order_payments\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`order_id\` INT UNSIGNED NOT NULL,
        \`tipe\` VARCHAR(30) NOT NULL,
        \`amount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
        \`bank_name\` VARCHAR(50) NULL,
        \`method\` VARCHAR(20) NULL,
        \`method_other\` VARCHAR(100) NULL,
        \`urutan\` INT NOT NULL DEFAULT 1,
        \`bukti_tf\` LONGTEXT NULL,
        \`bukti_tf_name\` VARCHAR(255) NULL,
        \`tanggal\` DATE NULL,
        \`tunai\` DECIMAL(15,2) NULL,
        \`trf\` DECIMAL(15,2) NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`idx_op_order\` (\`order_id\`),
        FOREIGN KEY (\`order_id\`) REFERENCES \`orders\` (\`id\`) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    // Belt-and-braces: if 028 still couldn't add the FK (say the
    // referenced column type on `orders` was ever tweaked), create the
    // table WITHOUT any foreign key. We rely on the app to keep
    // order_id in sync.
    name: '029_order_payments_no_fk',
    up: [
      `CREATE TABLE IF NOT EXISTS \`order_payments\` (
        \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
        \`order_id\` INT UNSIGNED NOT NULL,
        \`tipe\` VARCHAR(30) NOT NULL,
        \`amount\` DECIMAL(15,2) NOT NULL DEFAULT 0,
        \`bank_name\` VARCHAR(50) NULL,
        \`method\` VARCHAR(20) NULL,
        \`method_other\` VARCHAR(100) NULL,
        \`urutan\` INT NOT NULL DEFAULT 1,
        \`bukti_tf\` LONGTEXT NULL,
        \`bukti_tf_name\` VARCHAR(255) NULL,
        \`tanggal\` DATE NULL,
        \`tunai\` DECIMAL(15,2) NULL,
        \`trf\` DECIMAL(15,2) NULL,
        \`created_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (\`id\`),
        KEY \`idx_op_order\` (\`order_id\`)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`,
    ],
  },
  {
    // Finance approval gate between CS Selling and CS Order.
    //   NULL       → freshly saved by CS Selling, waiting Finance review.
    //   'APPROVED' → Finance verified the bukti TF; CS Order can now
    //                pick the order up in the Pembayaran dropdown.
    //   'REJECTED' → Finance flagged a problem; CS Selling sees the
    //                notes and can fix + resubmit.
    // The audit trail (who / when / notes) mirrors the gudang approval
    // columns on stage_rejects.
    name: '025_orders_finance_approval',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `finance_status` VARCHAR(20) NULL",
      "ALTER TABLE `orders` ADD COLUMN `finance_approved_by` VARCHAR(100) NULL",
      "ALTER TABLE `orders` ADD COLUMN `finance_approved_at` TIMESTAMP NULL",
      "ALTER TABLE `orders` ADD COLUMN `finance_notes` TEXT NULL",
    ],
  },
  {
    // Two-step CS Order handoff to Finance:
    //   1. CS Order fills Rincian Order (Pembayaran modal) → nothing
    //      goes to Finance yet, WO auto-created in Waiting List (locked).
    //   2. CS Order goes to Bukti Pembayaran submenu and uploads a
    //      transfer proof for each filled DP Produksi row. When done,
    //      bukti_uploaded flips to 1, finance_status resets to NULL,
    //      and the order shows in Approval Finance for full-invoice
    //      review.
    // Legacy orders that predate this two-step flow keep bukti_uploaded=0
    // and are gated only by finance_status (see Waiting List check).
    name: '030_orders_bukti_uploaded',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `bukti_uploaded` TINYINT(1) NOT NULL DEFAULT 0",
    ],
  },
  {
    // Pelunasan (final settlement) approval gate at the QC Final dan
    // Packing stage.
    //
    // Flow:
    //   • Produksi klik Selesai & Lanjut di QC Final → modal upload
    //     bukti pelunasan → submit → pelunasan_status='PENDING',
    //     WO tetap di QC Final dengan chip "Menunggu Finance".
    //   • Finance approve di Approval Finance → pelunasan_status =
    //     'APPROVED' + audit trail; server-side advance WO progress
    //     dari QC Final ke Shipment (mark QC Final SELESAI, buka
    //     Shipment TERSEDIA).
    //   • Finance reject → pelunasan_status='REJECTED', produksi
    //     bisa re-submit bukti dengan file baru.
    name: '031_orders_pelunasan',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `pelunasan_bukti_tf` LONGTEXT NULL",
      "ALTER TABLE `orders` ADD COLUMN `pelunasan_bukti_tf_name` VARCHAR(255) NULL",
      "ALTER TABLE `orders` ADD COLUMN `pelunasan_status` VARCHAR(20) NULL",
      "ALTER TABLE `orders` ADD COLUMN `pelunasan_notes` TEXT NULL",
      "ALTER TABLE `orders` ADD COLUMN `pelunasan_approved_by` VARCHAR(100) NULL",
      "ALTER TABLE `orders` ADD COLUMN `pelunasan_approved_at` TIMESTAMP NULL",
    ],
  },
  {
    // orders.diskon_pct: persen diskon yang CS Order pilih di Rincian
    // Order (0-100). Nilai Rupiah-nya dihitung on-the-fly: diskon_pct
    // × Grand Total ÷ 100.
    name: '032_orders_diskon',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `diskon_pct` INT NOT NULL DEFAULT 0",
    ],
  },
  {
    // orders.dp_prod_mode + orders.dp_prod_manual: DP Produksi bisa di-input
    // dua cara — 'pct' (persen dari Total Pembelian, default 70%) atau
    // 'nominal' (Rupiah manual, dipakai kalau customer transfer lebih/kurang
    // dari perhitungan persen). Kalau mode = 'nominal', dp_prod_manual jadi
    // nilai final (tidak lagi dikurangi DP Design/Diskon).
    name: '033_orders_dp_prod_mode',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `dp_prod_mode` VARCHAR(10) NOT NULL DEFAULT 'pct'",
      "ALTER TABLE `orders` ADD COLUMN `dp_prod_manual` BIGINT NOT NULL DEFAULT 0",
    ],
  },
  {
    // Master Barang CS: katalog barang khusus untuk CS Order — dipakai
    // di dropdown Nama Barang di Rincian Order supaya CS tinggal pilih
    // + isi QTY. Field harga jadi default price yang otomatis prefill.
    name: '034_barang_cs',
    up: [
      "CREATE TABLE IF NOT EXISTS `barang_cs` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`nama` VARCHAR(255) NOT NULL," +
        "`harga` BIGINT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Master Bank: daftar bank untuk dropdown "Nama Bank" di DP Desain
    // CS Selling (+ tempat lain yang butuh). Sebelumnya di-hardcode di
    // page.tsx (BANK_OPTIONS). Seed pakai daftar hardcode lama supaya
    // dropdown tidak kosong pas migration jalan pertama kali.
    name: '035_bank',
    up: [
      "CREATE TABLE IF NOT EXISTS `bank` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`nama` VARCHAR(100) NOT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "UNIQUE KEY `uniq_bank_nama` (`nama`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "INSERT IGNORE INTO `bank` (`nama`) VALUES " +
        "('BRI'),('BCA'),('BNI'),('MANDIRI'),('DANA'),('WISE'),('FLIP'),('F-BANK'),('SHOOPE PAY'),('GOPAY')",
    ],
  },
  {
    // Master Gudang: daftar gudang untuk dropdown Letak di form barang.
    // Seed 3 gudang default sesuai briefing.
    name: '036_gudang',
    up: [
      "CREATE TABLE IF NOT EXISTS `gudang` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`nama` VARCHAR(100) NOT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "UNIQUE KEY `uniq_gudang_nama` (`nama`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "INSERT IGNORE INTO `gudang` (`nama`) VALUES ('Gudang AVA'),('Gudang Ayres'),('Ayres Produksi')",
    ],
  },
  {
    // Barang: tambah kolom kode_barang (SKU Accurate), harga per satuan,
    // dan letak (gudang) sesuai briefing stok opname. Dipakai di form
    // Data Barang modal + tabel stok baru.
    name: '037_barang_stok_fields',
    up: [
      "ALTER TABLE `barang` ADD COLUMN `kode_barang` VARCHAR(50) NULL AFTER `id`",
      "ALTER TABLE `barang` ADD COLUMN `harga` BIGINT NOT NULL DEFAULT 0",
      "ALTER TABLE `barang` ADD COLUMN `letak` VARCHAR(100) NULL",
    ],
  },
  {
    // orders.bukti_notes: catatan keterangan yang diisi CS Order di menu
    // Bukti Pembayaran ketika order tidak punya DP (tidak pakai DP Desain
    // dan tidak pakai DP Produksi). Text dipakai Finance sebagai konteks
    // saat approve invoice tanpa bukti transfer.
    name: '038_orders_bukti_notes',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `bukti_notes` TEXT NULL",
    ],
  },
  {
    // Antrian Design: order yang sudah di-approve DP Design-nya oleh
    // Finance masuk ke menu Antrian Design (Design Awal → Revisi 1-3 →
    // Selesai). Baru setelah SELESAI baru muncul di dropdown Rincian
    // Order (CS Order).
    //
    // design_stage: 'AWAL' | 'REVISI_1' | 'REVISI_2' | 'REVISI_3' |
    //               'SELESAI' | NULL (legacy — skip antrian).
    // design_awal_at: baseline SLA (saat Finance approve DP Design).
    // design_stage_started_at: kapan pindah ke stage sekarang (untuk
    //                          track waktu tiap stage individual).
    // design_selesai_at: kapan design final di-mark selesai.
    name: '039_orders_design_stage',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `design_stage` VARCHAR(20) NULL",
      "ALTER TABLE `orders` ADD COLUMN `design_awal_at` TIMESTAMP NULL",
      "ALTER TABLE `orders` ADD COLUMN `design_stage_started_at` TIMESTAMP NULL",
      "ALTER TABLE `orders` ADD COLUMN `design_selesai_at` TIMESTAMP NULL",
    ],
  },
  {
    // Auto-grant 'Antrian Design' menu access ke setiap role yang sudah
    // punya 'CS Selling'. Tanpa ini, user existing yang menuAccess-nya
    // eksplisit di-set di role_menu_access tidak akan lihat menu baru
    // di sidebar meski secara logic sudah eligible.
    // Super admin tidak butuh row di role_menu_access — dia bypass via
    // is_super_admin flag di route auth.
    name: '040_grant_antrian_design',
    up: [
      "INSERT IGNORE INTO `role_menu_access` (`role_id`, `menu_name`) " +
        "SELECT DISTINCT `role_id`, 'Antrian Design' FROM `role_menu_access` " +
        "WHERE `menu_name` = 'CS Selling'",
    ],
  },
  {
    // Barang CS hitung_qty: apakah barang ini masuk ke jumlah qty utama
    // (default 1 = ya) atau cuma aksesoris/pelengkap (0). Dipakai waktu
    // auto-create shadow WO — totalQty di work_orders.jumlah tidak boleh
    // ikut-menghitung aksesoris supaya kapasitas produksi akurat.
    name: '041_barang_cs_hitung_qty',
    up: [
      "ALTER TABLE `barang_cs` ADD COLUMN `hitung_qty` TINYINT(1) NOT NULL DEFAULT 1",
    ],
  },
  {
    // Antrian Design Reject: customer batal lanjut pesanan padahal
    // sudah bayar DP Design. CS Design tekan tombol 'Batalkan' → order
    // design_stage jadi 'REJECTED' + design_rejected_at diisi timestamp.
    //
    // Filter existing di pembayaran-modal (`design_stage IN (NULL,
    // 'SELESAI')`) otomatis mengecualikan REJECTED — order tidak akan
    // muncul di dropdown Rincian Order CS Order.
    name: '042_orders_design_rejected_at',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `design_rejected_at` TIMESTAMP NULL",
    ],
  },
  {
    // Alasan reject — wajib diisi CS Design lewat modal batalkan.
    // Ditampilkan di tabel History Reject supaya bisa audit kenapa
    // customer batal.
    name: '044_orders_design_reject_reason',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `design_reject_reason` TEXT NULL",
    ],
  },
  {
    // Auto-grant menu 'Antrian Design' juga cover sub-menu History
    // Reject — pakai satu key menu supaya sidebar filter tidak perlu
    // 2 entry per role.
    name: '043_grant_antrian_design_history_reject',
    up: [
      // No-op — MENU_HREF_MAP di layout.tsx map 'Antrian Design' ke
      // 2 route (/antrian-design + /antrian-design/history-reject).
      // Row role_menu_access existing 'Antrian Design' otomatis grant
      // ke 2 route.
      "SELECT 1",
    ],
  },
  {
    // Line Jahit: catatan jahit internal per tanggal + customer, dengan
    // 3 kategori paket (STANDAR / KLASIK / PRO) × 2 tipe (Atasan /
    // Celana) = 6 kolom qty. Summary total per paket + grand total
    // dihitung di client.
    name: '045_line_jahit',
    up: [
      "CREATE TABLE IF NOT EXISTS `line_jahit` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(255) NOT NULL," +
        "`standar_atasan` INT NOT NULL DEFAULT 0," +
        "`standar_celana` INT NOT NULL DEFAULT 0," +
        "`klasik_atasan` INT NOT NULL DEFAULT 0," +
        "`klasik_celana` INT NOT NULL DEFAULT 0," +
        "`pro_atasan` INT NOT NULL DEFAULT 0," +
        "`pro_celana` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_lj_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Auto-grant menu 'Line Jahit' ke setiap role yang punya 'Produksi' —
    // asumsi tim produksi yang input data jahit internal.
    name: '046_grant_line_jahit',
    up: [
      "INSERT IGNORE INTO `role_menu_access` (`role_id`, `menu_name`) " +
        "SELECT DISTINCT `role_id`, 'Line Jahit' FROM `role_menu_access` " +
        "WHERE `menu_name` = 'Produksi'",
    ],
  },
  {
    // Seed data historis Line Jahit April-Juli 2026 (293 baris) dari file
    // Excel operator. Tracking via _migrations — hanya jalan sekali.
    name: '047_line_jahit_seed_2026',
    up: [LINE_JAHIT_SEED_2026_SQL],
  },
  {
    // Config paket Line Jahit — nama display + prefix kolom di tabel
    // line_jahit. Dipakai supaya operator bisa nambah paket baru
    // (WARRIOR, dll) via UI, dan endpoint /api/line-jahit/tambah-paket
    // yang menjalankan ALTER TABLE ADD COLUMN sesuai prefix.
    name: '048_line_jahit_paket',
    up: [
      "CREATE TABLE IF NOT EXISTS `line_jahit_paket` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`nama` VARCHAR(64) NOT NULL," +
        "`kolom_prefix` VARCHAR(32) NOT NULL," +
        "`urutan` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "UNIQUE KEY `uk_lj_paket_nama` (`nama`)," +
        "UNIQUE KEY `uk_lj_paket_prefix` (`kolom_prefix`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "INSERT IGNORE INTO `line_jahit_paket` (`nama`, `kolom_prefix`, `urutan`) VALUES " +
        "('STANDAR', 'standar', 1), ('KLASIK', 'klasik', 2), ('PRO', 'pro', 3)",
    ],
  },
  {
    // Pencatatan kedatangan penjahit per hari. Append-only log, tidak
    // ada uniqueness constraint di tanggal — operator boleh input lebih
    // dari satu record per tanggal kalau perlu.
    name: '049_penjahit_attendance',
    up: [
      "CREATE TABLE IF NOT EXISTS `penjahit_attendance` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`jumlah_standar` INT NOT NULL DEFAULT 0," +
        "`jumlah_special` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_pa_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Rate per paket per tipe (atasan/celana) — dipakai untuk konversi
    // ke poin. Base rate = 5000 (Standar Atasan = 1 poin), rate lain
    // di-scale relatif. Contoh: Klasik Atasan 7000 → 1.4 poin.
    // Seed 3 paket default sesuai rate card AYRES.
    name: '050_line_jahit_paket_rate',
    up: [
      "ALTER TABLE `line_jahit_paket` " +
        "ADD COLUMN `rate_atasan` INT NOT NULL DEFAULT 5000, " +
        "ADD COLUMN `rate_celana` INT NOT NULL DEFAULT 5000",
      "UPDATE `line_jahit_paket` SET `rate_atasan` = 5000, `rate_celana` = 5000 WHERE `kolom_prefix` = 'standar'",
      "UPDATE `line_jahit_paket` SET `rate_atasan` = 7000, `rate_celana` = 6000 WHERE `kolom_prefix` = 'klasik'",
      "UPDATE `line_jahit_paket` SET `rate_atasan` = 8500, `rate_celana` = 6000 WHERE `kolom_prefix` = 'pro'",
    ],
  },
  {
    // Backfill work_orders.customer_nama dari orders.customer_nama.
    // WO copy customer_nama saat dibuat, jadi kalau operator rename
    // customer di CS Selling setelah WO exist, WO stale. Ini fix
    // sekali untuk data yang sudah terlanjur out-of-sync. Prevention
    // (auto-cascade saat orders update) dilakukan di API layer.
    name: '051_backfill_wo_customer_nama',
    up: [
      "UPDATE `work_orders` wo " +
        "JOIN `orders` o ON o.id = wo.order_id " +
        "SET wo.customer_nama = o.customer_nama " +
        "WHERE COALESCE(wo.customer_nama, '') <> COALESCE(o.customer_nama, '')",
    ],
  },
  {
    // Form input harian CS Selling: jumlah leads yang masuk +
    // closingan yang berhasil di tanggal itu, di-attribute ke
    // satu lead (source). Append-only log — operator boleh input
    // multiple record per (lead, tanggal) kalau perlu re-adjust.
    name: '052_cs_form_leads',
    up: [
      "CREATE TABLE IF NOT EXISTS `cs_form_leads` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`lead_id` INT UNSIGNED NOT NULL," +
        "`tanggal` DATE NOT NULL," +
        "`jumlah_leads` INT NOT NULL DEFAULT 0," +
        "`jumlah_closingan` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_cfl_tanggal` (`tanggal`)," +
        "KEY `idx_cfl_lead` (`lead_id`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // WO1 (wo_spesifikasi) sekarang menyimpan Penanggung Jawab per 14
    // stage produksi (Approval Design, Approval Pattern, Proofing,
    // Printing Layout, Approval Layout, Printing Process, Sublim Press,
    // QC panel Process, Fabric Cutting, QC Cutting, Sewing, QC Jersey,
    // Finishing, Shipment). Disimpan sebagai JSON supaya kalau nanti
    // urutan / nama stage berubah, tinggal edit di layer aplikasi tanpa
    // migrate schema.
    name: '053_wo_spesifikasi_penanggung_jawab',
    up: [
      "ALTER TABLE `wo_spesifikasi` ADD COLUMN `penanggung_jawab_json` LONGTEXT NULL",
    ],
  },
  {
    // WO2 web form: Detail Ukuran Tim. Satu row per anggota tim dengan
    // pengukuran per bagian (BD, BB, Lengan Kanan/Kiri, Lis Lengan
    // Kanan/Kiri, Var Kerah, Kerah) + info umum (nama, NP, size, dua
    // KET, penjahit). NP = nomor punggung.
    name: '054_wo_ukuran_tim',
    up: [
      "CREATE TABLE IF NOT EXISTS `wo_ukuran_tim` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`work_order_id` INT UNSIGNED NOT NULL," +
        "`urutan` INT NOT NULL DEFAULT 0," +
        "`nama` VARCHAR(150) NULL," +
        "`np` VARCHAR(30) NULL," +
        "`size` VARCHAR(30) NULL," +
        "`ket1` VARCHAR(100) NULL," +
        "`ket2` VARCHAR(100) NULL," +
        "`bd` VARCHAR(30) NULL," +
        "`bb` VARCHAR(30) NULL," +
        "`lengan_kanan` VARCHAR(30) NULL," +
        "`lengan_kiri` VARCHAR(30) NULL," +
        "`lis_lengan_kanan` VARCHAR(30) NULL," +
        "`lis_lengan_kiri` VARCHAR(30) NULL," +
        "`var_kerah` VARCHAR(50) NULL," +
        "`kerah` VARCHAR(50) NULL," +
        "`penjahit` VARCHAR(100) NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_wut_wo` (`work_order_id`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // WO3 Form Pengiriman punya section PROMO + BONUS di sisi kanan
    // (di luar tabel per-anggota). Disimpan di work_orders langsung
    // sebagai kolom TEXT — 1 promo + 1 bonus per WO, bukan per item.
    name: '055_work_orders_pengiriman_promo_bonus',
    up: [
      "ALTER TABLE `work_orders` ADD COLUMN `pengiriman_promo` TEXT NULL",
      "ALTER TABLE `work_orders` ADD COLUMN `pengiriman_bonus` TEXT NULL",
    ],
  },
  {
    // WO2 Detail Ukuran Tim sekarang punya kolom dynamic — operator
    // bisa tambah header (single atau grouped dengan sub-columns) dan
    // hapus kolom. Config kolom disimpan JSON di work_orders,
    // value row disimpan JSON di wo_ukuran_tim.data_json. Kolom legacy
    // (nama/np/size/…) tetap dipertahankan untuk backward compat —
    // saat load, value legacy di-merge ke data_json kalau data_json
    // masih kosong; saat save, semua write ke data_json.
    name: '056_wo2_dynamic_kolom',
    up: [
      "ALTER TABLE `work_orders` ADD COLUMN `wo2_kolom_json` LONGTEXT NULL",
      "ALTER TABLE `wo_ukuran_tim` ADD COLUMN `data_json` LONGTEXT NULL",
    ],
  },
  {
    // Antrian Design: operator bisa isi alasan keterlambatan SLA per
    // order. Klik chip 'Terlambat SLA' di card → popup textarea →
    // simpan ke kolom ini. Muncul di sebelah chip sebagai badge kecil
    // supaya rekan setim bisa langsung tau kenapa telat.
    name: '057_orders_keterlambatan_reason',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `keterlambatan_reason` TEXT NULL",
    ],
  },
  {
    // Seed opsi Leads 'AYRES SOLO' untuk dropdown Form Leads Harian
    // (cs-selling / form-leads). Insert only kalau belum ada — nama
    // di-check case-insensitive (LOWER) supaya idempotent.
    name: '058_seed_lead_ayres_solo',
    up: [
      "INSERT INTO `leads` (`nama`) " +
        "SELECT 'AYRES SOLO' FROM DUAL " +
        "WHERE NOT EXISTS (SELECT 1 FROM `leads` WHERE LOWER(`nama`) = 'ayres solo')",
    ],
  },
  {
    // Order yang dibuat dari data reseller (CS Selling pick reseller
    // di create-order-drawer) di-snapshot ke 3 kolom ini supaya:
    //   • Grafik reseller history order tidak perlu cross-DB join
    //     (reseller di DB terpisah u768480753_perusahaan).
    //   • Kalau reseller di DB sumber ke-update/hapus, riwayat order
    //     tetap valid (snapshot immutable).
    //   • Filter order by reseller cepat (kolom local, indexed lebih
    //     mudah).
    // Semua nullable — order non-reseller tidak isi field ini.
    name: '059_orders_reseller_snapshot',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `reseller_id` VARCHAR(64) NULL",
      "ALTER TABLE `orders` ADD COLUMN `reseller_nama` VARCHAR(255) NULL",
      "ALTER TABLE `orders` ADD COLUMN `reseller_kota` VARCHAR(120) NULL",
      "ALTER TABLE `orders` ADD INDEX `idx_orders_reseller_id` (`reseller_id`)",
      "ALTER TABLE `orders` ADD INDEX `idx_orders_reseller_kota` (`reseller_kota`)",
    ],
  },
  {
    // History Produksi status pengiriman ke customer. Setelah WO selesai
    // (orders.status=DONE), operator produksi centang 'Status Terkirim'
    // di History Produksi:
    //   • status_terkirim: TINYINT(1), 1 = sudah dikirim
    //   • status_terkirim_at: TIMESTAMP saat centang aksi
    // Order dengan status_terkirim=1 muncul di menu Laporan Finance
    // sebagai audit trail — Finance bisa lihat rincian order awal.
    name: '060_orders_status_terkirim',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `status_terkirim` TINYINT(1) NOT NULL DEFAULT 0",
      "ALTER TABLE `orders` ADD COLUMN `status_terkirim_at` TIMESTAMP NULL",
      "ALTER TABLE `orders` ADD INDEX `idx_orders_status_terkirim` (`status_terkirim`)",
    ],
  },
  {
    // WO1 spec card: 2 cell kiri-bawah ('EXPORT & ICC PRINT' label + nilai
    // export) sekarang bisa di-edit inline langsung di card. Nilai kanan
    // sudah pakai kolom export_icc; label kiri dulu hardcoded → tambah
    // kolom export_icc_label supaya bisa diubah & tersimpan. NULL = pakai
    // default 'EXPORT & ICC PRINT'.
    name: '061_wo_spesifikasi_export_icc_label',
    up: [
      "ALTER TABLE `wo_spesifikasi` ADD COLUMN `export_icc_label` VARCHAR(120) NULL",
    ],
  },
  {
    // WO4 Form Permintaan Gudang multi-form. Beberapa WO butuh > 1 form
    // (misal jersey + pants dengan bahan berbeda). Tambah form_no supaya
    // 1 WO bisa punya banyak form independent, masing-masing 16 items
    // fixed + 6 sizes + extras.
    //
    // form_no default 1 → existing rows dianggap Form #1 (backward compat).
    // Index composite (work_order_id, form_no) untuk group + query cepat.
    name: '062_wo_permintaan_gudang_form_no',
    up: [
      "ALTER TABLE `wo_permintaan_gudang` ADD COLUMN `form_no` INT NOT NULL DEFAULT 1",
      "ALTER TABLE `wo_permintaan_gudang` ADD INDEX `idx_wo_pg_form` (`work_order_id`, `form_no`)",
    ],
  },
  {
    // Menu "Stok" (single link) di-restructure jadi parent "Gudang" dengan
    // sub-menu Stok + Forecasting Bahan + Real Pengeluaran Bahan + Pembelian
    // Bahan. Semua role yang sebelumnya punya akses 'Stok' otomatis dapat
    // akses 'Gudang' supaya tidak kehilangan visibility menu.
    // INSERT IGNORE untuk avoid duplicate kalau row 'Gudang' sudah manual di-set.
    name: '063_role_menu_stok_to_gudang',
    up: [
      "INSERT IGNORE INTO `role_menu_access` (`role_id`, `menu_name`) " +
        "SELECT DISTINCT `role_id`, 'Gudang' FROM `role_menu_access` " +
        "WHERE `menu_name` = 'Stok'",
    ],
  },
  {
    // Laporan Produksi punya kolom KET dan NOTE per WO yang di-edit
    // langsung di halaman laporan (bukan sync dari kolom lain). KET =
    // catatan kecil per baris (default kosong), NOTE = catatan longer
    // form (contoh: "ANTRI FINISHING", "KURANG 2 JERSEY").
    name: '064_work_orders_laporan_ket_note',
    up: [
      "ALTER TABLE `work_orders` ADD COLUMN `laporan_ket` TEXT NULL",
      "ALTER TABLE `work_orders` ADD COLUMN `laporan_note` TEXT NULL",
    ],
  },
  {
    // Seed aksesoris ke barang_cs supaya rincian order dengan line item
    // KERAH / ukuran (XL/XXL/dst) tidak ikut nge-inflate wo.jumlah di
    // menu Produksi. Semua di-set hitung_qty=0 (MASUK QTY=Tidak).
    // INSERT IGNORE — kalau operator sudah manual add & set hitung_qty=1,
    // tidak overwrite. Harga 0 (aksesoris cuma add-on ke jersey utama).
    name: '065_seed_barang_cs_aksesoris',
    up: [
      "INSERT IGNORE INTO `barang_cs` (`nama`, `harga`, `hitung_qty`) VALUES " +
        "('KERAH KOMBINASI', 0, 0)," +
        "('KERAH RAJUT', 0, 0)," +
        "('KERAH RIB', 0, 0)," +
        "('KERAH SUBLIM', 0, 0)," +
        "('LENGAN PANJANG', 0, 0)," +
        "('REFLEKTIF', 0, 0)," +
        "('XS', 0, 0),('S', 0, 0),('M', 0, 0),('L', 0, 0)," +
        "('XL', 0, 0),('XXL', 0, 0),('2XL', 0, 0)," +
        "('XXXL', 0, 0),('3XL', 0, 0),('4XL', 0, 0),('5XL', 0, 0)",
    ],
  },
  {
    // One-time cleanup: user request untuk mulai dari nol di menu Stok.
    // Kosongkan barang (master data barang), stok (qty per barang), dan
    // stok_adjustment (riwayat mutasi). Migration idempotent — hanya
    // jalan sekali (nama di-track di _migrations). Kalau nanti perlu
    // reset lagi, buat migration baru dengan nama beda.
    //
    // Nullify wo_permintaan_gudang.barang_id dulu supaya DELETE barang
    // tidak fail karena FK (deducted stok reference). Data WO tetap
    // ada, cuma link barang-nya hilang.
    //
    // AUTO_INCREMENT reset ke 1 supaya ID baru mulai dari ID-1.
    name: '066_clear_stok_data',
    up: [
      "DELETE FROM `stok_adjustment`",
      "DELETE FROM `stok`",
      // Nullify wo_permintaan_gudang.barang_id kalau kolomnya ada.
      // Pakai dynamic SQL via prepared stmt supaya tidak fail kalau kolom
      // belum ada (deployment lama tanpa deduct-stok flow).
      "SET @has_col := (SELECT COUNT(*) FROM information_schema.COLUMNS " +
        "WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'wo_permintaan_gudang' " +
        "AND COLUMN_NAME = 'barang_id')",
      "SET @sql := IF(@has_col > 0, " +
        "'UPDATE `wo_permintaan_gudang` SET `barang_id` = NULL WHERE `barang_id` IS NOT NULL', " +
        "'DO 0')",
      "PREPARE stmt FROM @sql",
      "EXECUTE stmt",
      "DEALLOCATE PREPARE stmt",
      "DELETE FROM `barang`",
      "ALTER TABLE `barang` AUTO_INCREMENT = 1",
      "ALTER TABLE `stok` AUTO_INCREMENT = 1",
      "ALTER TABLE `stok_adjustment` AUTO_INCREMENT = 1",
    ],
  },
  {
    // Forecasting Bahan — perkiraan kebutuhan bahan per WO.
    //
    // wo_forecast: 1 row per WO (header). Menandai bahwa forecast
    //   sudah dibuat — WO tanpa row header tidak muncul di list
    //   Forecasting Bahan (mereka available di picker "Buat Forecasting").
    // wo_forecast_bahan: baris detail per bagian (KAIN UTAMA/AUTENTIC/XS/dst)
    //   dengan bahan + warna + kuantitas. Struktur mirror wo_permintaan_gudang
    //   tapi TERPISAH — forecasting tidak mempengaruhi stok asli.
    //
    // Kalau stok bahan < kuantitas forecast → tampilkan warning di modal
    // + banner di menu Stok. Tapi tidak deduct dari stok sungguhan.
    name: '067_wo_forecast_bahan',
    up: [
      "CREATE TABLE IF NOT EXISTS `wo_forecast` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`work_order_id` INT UNSIGNED NOT NULL," +
        "`notes` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "UNIQUE KEY `uniq_forecast_wo` (`work_order_id`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `wo_forecast_bahan` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`work_order_id` INT UNSIGNED NOT NULL," +
        "`form_no` INT NOT NULL DEFAULT 1," +
        "`urutan` INT NOT NULL DEFAULT 0," +
        "`kategori` VARCHAR(50) NULL," +
        "`bagian` VARCHAR(100) NULL," +
        "`bahan` VARCHAR(255) NULL," +
        "`warna` VARCHAR(100) NULL," +
        "`kuantitas` DECIMAL(12,2) NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_forecast_bahan_wo` (`work_order_id`, `form_no`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Real Pengeluaran Bahan — actual pengeluaran bahan dari gudang per WO.
    // Beda dengan wo_forecast (perkiraan), wo_pengeluaran ini SUDAH deduct
    // stok. Setiap save bikin stok_adjustment row 'Keluar' untuk audit trail.
    //
    // wo_pengeluaran: 1 row per WO (header), UNIQUE work_order_id supaya
    //   satu WO cuma bisa punya 1 record pengeluaran final (bukan idempotent
    //   log — kalau edit, replace saja).
    // wo_pengeluaran_bahan: detail baris (bagian/bahan/warna/kuantitas).
    //   Struktur sama dengan wo_forecast_bahan supaya form template konsisten.
    name: '068_wo_pengeluaran_bahan',
    up: [
      "CREATE TABLE IF NOT EXISTS `wo_pengeluaran` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`work_order_id` INT UNSIGNED NOT NULL," +
        "`notes` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "UNIQUE KEY `uniq_pengeluaran_wo` (`work_order_id`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `wo_pengeluaran_bahan` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`work_order_id` INT UNSIGNED NOT NULL," +
        "`form_no` INT NOT NULL DEFAULT 1," +
        "`urutan` INT NOT NULL DEFAULT 0," +
        "`kategori` VARCHAR(50) NULL," +
        "`bagian` VARCHAR(100) NULL," +
        "`bahan` VARCHAR(255) NULL," +
        "`warna` VARCHAR(100) NULL," +
        "`kuantitas` DECIMAL(12,2) NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_pengeluaran_bahan_wo` (`work_order_id`, `form_no`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Pembelian Bahan — form permintaan barang dari tim Gudang yang
    // di-approve oleh Finance. Alur:
    //   1. Gudang isi form (nama pemohon, divisi, jabatan, alasan) +
    //      list barang (nama/qty/harga/jumlah). Submit → status='SUBMITTED'.
    //   2. Muncul di menu Finance → Pembelian Barang Gudang untuk review.
    //   3. Finance approve/reject. Kalau approve, status='APPROVED' + timestamp.
    //      Kalau reject, status='REJECTED' + finance_notes alasan.
    //   4. Gudang bisa lihat status di history.
    // Tidak nge-deduct atau add stok — cuma workflow approval finance.
    // Stok masuk baru di-input operator setelah barang fisik datang
    // (via menu Stok manual atau nanti auto-flow).
    name: '069_pembelian_bahan',
    up: [
      "CREATE TABLE IF NOT EXISTS `pembelian_bahan` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`no_formulir` VARCHAR(50) NULL," +
        "`tanggal` DATE NULL," +
        "`pemohon` VARCHAR(150) NULL," +
        "`divisi` VARCHAR(100) NULL," +
        "`jabatan` VARCHAR(100) NULL," +
        "`alasan` TEXT NULL," +
        "`total` BIGINT NOT NULL DEFAULT 0," +
        "`status` VARCHAR(30) NOT NULL DEFAULT 'SUBMITTED'," +
        "`finance_notes` TEXT NULL," +
        "`finance_at` TIMESTAMP NULL," +
        "`finance_by` VARCHAR(150) NULL," +
        "`created_by` VARCHAR(150) NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_pb_status` (`status`)," +
        "KEY `idx_pb_created` (`created_at`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `pembelian_bahan_item` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`pembelian_id` INT UNSIGNED NOT NULL," +
        "`urutan` INT NOT NULL DEFAULT 0," +
        "`nama_barang` VARCHAR(255) NULL," +
        "`jumlah_item` DECIMAL(12,2) NOT NULL DEFAULT 0," +
        "`satuan` VARCHAR(50) NULL," +
        "`harga` BIGINT NOT NULL DEFAULT 0," +
        "`total` BIGINT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_pbi_pembelian` (`pembelian_id`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Seed master barang dari daftar Accurate (2 batch: batch pertama
    // = accessories & logo, batch kedua = kain-kain). User request seed
    // hanya kode_barang + nama; harga/satuan/tipe/letak diisi manual
    // via menu Stok. Default letak = 'Gudang Ayres' (satu-satunya
    // gudang aktif). Migration 066 sebelumnya sudah clear barang table
    // jadi seed ini mulai dari kondisi kosong.
    name: '070_seed_barang_master_accurate',
    up: [
      // base schema barang.tipe_barang_id NOT NULL tanpa default → fail
      // untuk INSERT tanpa kolom itu. Ubah jadi NULLable dulu supaya seed
      // + form Data Barang (yang kirim tipe_barang_id=null saat jenis
      // belum dipilih) sama-sama jalan. Idempotent — MODIFY safe kalau
      // sudah NULL sebelumnya.
      "ALTER TABLE `barang` MODIFY COLUMN `tipe_barang_id` INT UNSIGNED NULL",
      "INSERT INTO `barang` (`kode_barang`, `nama`, `letak`) VALUES " +
        "('100923','AUTHENTIC 3D PRO CHAMELEON','Gudang Ayres')," +
        "('BB100270','AUTHENTIC WOVEN','Gudang Ayres')," +
        "('100873','CENTERFOLD WOVEN RETAIL','Gudang Ayres')," +
        "('100884','ELASTIC PANTS','Gudang Ayres')," +
        "('BB100707','KERAH RAJUT JACQUARD 3 PLY','Gudang Ayres')," +
        "('BB100703','LENGAN RAJUT JACQUARD 4 PLY','Gudang Ayres')," +
        "('BB100708','LIS LENGAN JACQUARD MAROON','Gudang Ayres')," +
        "('BB100622','LOGO AUTHENTIC NUSANTARA CHAMELEON','Gudang Ayres')," +
        "('BB100623','LOGO AUTHENTIC NUSANTARA WOVEN','Gudang Ayres')," +
        "('BB350','LOGO AYRES 3D WARNA HITAM BARU','Gudang Ayres')," +
        "('BB351','LOGO AYRES 3D WARNA PUTIH BARU','Gudang Ayres')," +
        "('BB100624','LOGO AYRES TIMBUL','Gudang Ayres')," +
        "('BB100625','LOGO RUBBER PSS','Gudang Ayres')," +
        "('BB100627','LOGO TIMNAS 3D','Gudang Ayres')," +
        "('100872','OUTER WOVEN RETAIL','Gudang Ayres')," +
        "('BB100628','RUBBER AUTHENTIC PSS','Gudang Ayres')," +
        "('BB100683','RUBBER GARUDA','Gudang Ayres')," +
        "('100864','RUBBER LOGO','Gudang Ayres')," +
        "('BB100629','RUBBER TIMBUL AUTHENTIC 3D PRO','Gudang Ayres')," +
        "('100871','SATIN AYRES RETAIL','Gudang Ayres')," +
        "('100870','SATIN SIZE RETAIL','Gudang Ayres')," +
        "('BB100621','SCORELAB PSS','Gudang Ayres')," +
        "('100853','SLIP AYRES PRO','Gudang Ayres')," +
        "('100836','TAFETA WASHTAG','Gudang Ayres')," +
        "('100863','TALI CELANA','Gudang Ayres')," +
        "('100860','TALI KERAH JERSEY','Gudang Ayres')," +
        "('100915','TATAMI LOKAL','Gudang Ayres')," +
        "('BB353','TULISAN AYRES 3D WARNA HITAM BARU','Gudang Ayres')," +
        "('BB352','TULISAN AYRES 3D WARNA PUTIH BARU','Gudang Ayres')," +
        "('BB100889','WEBBING','Gudang Ayres')," +
        // Kain-kain
        "('BB59','AIRWALK','Gudang Ayres')," +
        "('BB100269','AIRWALK HITAM','Gudang Ayres')," +
        "('100925','AIRWALK MAROON','Gudang Ayres')," +
        "('100842','ALPHINA PUTIH','Gudang Ayres')," +
        "('100944','ASMAT PUTIH','Gudang Ayres')," +
        "('BB100590','BABY TERY','Gudang Ayres')," +
        "('100943','BATIK PUTIH','Gudang Ayres')," +
        "('BB64','BENZEMA PUTIH','Gudang Ayres')," +
        "('244','BORKAS HITAM','Gudang Ayres')," +
        "('100945','BORNEO PUTIH','Gudang Ayres')," +
        "('BB164','BRAZIL ABU MUDA','Gudang Ayres')," +
        "('BB308','BRAZIL ABU TUA','Gudang Ayres')," +
        "('BB253','BRAZIL BENHUR','Gudang Ayres')," +
        "('100829','BRAZIL BIRU ITALY','Gudang Ayres')," +
        "('BB100769','BRAZIL BIRU LANGIT','Gudang Ayres')," +
        "('100764','BRAZIL COKLAT','Gudang Ayres')," +
        "('BB100763','BRAZIL CREAM','Gudang Ayres')," +
        "('BB279','BRAZIL FANTA','Gudang Ayres')," +
        "('BB176','BRAZIL HIJAU ARMY','Gudang Ayres')," +
        "('BB84','BRAZIL HIJAU BOTOL','Gudang Ayres')," +
        "('BB86','BRAZIL HIJAU FUJI','Gudang Ayres')," +
        "('BB100694','BRAZIL HIJAU STABILO','Gudang Ayres')," +
        "('BB329','BRAZIL KENARI','Gudang Ayres')," +
        "('100828','BRAZIL KUBUS 2','Gudang Ayres')," +
        "('BB149','BRAZIL MAROON (MERAH HATI)','Gudang Ayres')," +
        "('BB68','BRAZIL MERAH CABE','Gudang Ayres')," +
        "('100932','BRAZIL NATION','Gudang Ayres')," +
        "('BB71','BRAZIL NAVY','Gudang Ayres')," +
        "('BB69','BRAZIL ORANGE','Gudang Ayres')," +
        "('BB342','BRAZIL PINK BABY','Gudang Ayres')," +
        "('BB50','BRAZIL PUTIH','Gudang Ayres')," +
        "('BB142','BRAZIL TOSCA 1','Gudang Ayres')," +
        "('BB144','BRAZIL TOSCA TUA','Gudang Ayres')," +
        "('BB150','BRAZIL TURKIS','Gudang Ayres')," +
        "('BB85','BRAZIL UNGU','Gudang Ayres')," +
        "('BB264','BRAZIL UNGU NEW','Gudang Ayres')," +
        "('BB310','BRAZIL UNGU TUA','Gudang Ayres')," +
        "('100815','BRAZIL VIOLET','Gudang Ayres')," +
        "('BB55','BRICK PUTIH','Gudang Ayres')," +
        "('BB56','BRIKET PUTIH','Gudang Ayres')," +
        "('BB66','BUGGATI PUTIH','Gudang Ayres')," +
        "('100948','CENTURY ABU MUDA','Gudang Ayres')," +
        "('100947','CENTURY ABU TUA','Gudang Ayres')," +
        "('100946','CENTURY HITAM','Gudang Ayres')," +
        "('BB60','CORDOBA PUTIH','Gudang Ayres')," +
        "('100076','COTTON COMBED 24S HITAM','Gudang Ayres')," +
        "('100867','CRINKLE','Gudang Ayres')," +
        "('BB100781','D23 STABILO','Gudang Ayres')," +
        "('100748','D23/ELJA','Gudang Ayres')," +
        "('100868','DESPO','Gudang Ayres')," +
        "('BB287','DROPNEEDLE ABU TUA','Gudang Ayres')," +
        "('BB288','DROPNEEDLE BENHUR','Gudang Ayres')," +
        "('BB286','DROPNEEDLE HITAM','Gudang Ayres')," +
        "('BB289','DROPNEEDLE NAVY','Gudang Ayres')," +
        "('BB65','DROPNEEDLE PUTIH','Gudang Ayres')," +
        "('BB100221','DRYFIT CHEVRON PUTIH','Gudang Ayres')," +
        "('BB87','EMBOSS MIX','Gudang Ayres')," +
        "('BB62','EMBOSS STRAW','Gudang Ayres')," +
        "('BB57','EMBOSS TOPO PUTIH','Gudang Ayres')," +
        "('100988','ENGLAND PUTIH','Gudang Ayres')," +
        "('100949','HOLLAND PUTIH','Gudang Ayres')," +
        "('BB100281','JACQUARD ARMY PUTRA ANGGREK','Gudang Ayres')," +
        "('BB100677','JACQUARD DYNAMIC','Gudang Ayres')," +
        "('100876','JACQUARD ETNIK PUTIH','Gudang Ayres')," +
        "('100877','JACQUARD SPIDER PUTIH','Gudang Ayres')," +
        "('100878','JACQUARD UNO PUTIH','Gudang Ayres')," +
        "('BB63','JALA ERBIN','Gudang Ayres')," +
        "('100887','JALA ERBIN KUNING KENARI','Gudang Ayres')," +
        "('100885','JALA ERBIN MERAH CABE','Gudang Ayres')," +
        "('100886','JALA ERBIN TURKISH','Gudang Ayres')," +
        "('BB100684','KAIN TLP HITAM','Gudang Ayres')," +
        "('BB100685','KAIN TLP PUTIH','Gudang Ayres')," +
        "('BB100648','LIGHTNING PUTIH','Gudang Ayres')," +
        "('BB100588','LOTTO DONGKER','Gudang Ayres')," +
        "('BB96','LOTTO HITAM','Gudang Ayres')," +
        "('100977','LOTTO KUNING KENAR','Gudang Ayres')," +
        "('100846','LOTTO MERAH CABE','Gudang Ayres')," +
        "('BB95','LOTTO PUTIH','Gudang Ayres')," +
        "('100939','MICROTEX','Gudang Ayres')," +
        "('100848','MILANO BENHUR','Gudang Ayres')," +
        "('BB82','MILANO BIRU','Gudang Ayres')," +
        "('100809','MILANO BIRU LANGIT','Gudang Ayres')," +
        "('100914','MILANO FINISH PACIFIC','Gudang Ayres')," +
        "('BB81','MILANO HIJAU BOTOL','Gudang Ayres')," +
        "('100847','MILANO HIJAU FUJI','Gudang Ayres')," +
        "('BB77','MILANO HITAM','Gudang Ayres')," +
        "('BB79','MILANO KUNING','Gudang Ayres')," +
        "('BB78','MILANO MAROON','Gudang Ayres')," +
        "('100931','MILANO NATION','Gudang Ayres')," +
        "('BB334','MILANO NAVY','Gudang Ayres')," +
        "('BB83','MILANO ORANGE','Gudang Ayres')," +
        "('BB52','MILANO PUTIH','Gudang Ayres')," +
        "('100855','MILANO TOSCA BABY','Gudang Ayres')," +
        "('100849','MILANO TURQOISE','Gudang Ayres')," +
        "('BB54','MU PUTIH','Gudang Ayres')," +
        "('BB100784','PIQUE','Gudang Ayres')," +
        "('BB100586','PUMA PUTIH EVOTEX','Gudang Ayres')," +
        "('BB100687','RIB BARU','Gudang Ayres')," +
        "('100875','RIB COTTON COMBED','Gudang Ayres')," +
        "('BB100548','RIB HYGET PUTRA ANGGREK','Gudang Ayres')," +
        "('BB100674','SCUBA','Gudang Ayres')," +
        "('100851','SCUBA NAVY','Gudang Ayres')," +
        "('BB182','SERENA BIRU','Gudang Ayres')," +
        "('BB94','SEVILA/ WAFEL MINI MINI','Gudang Ayres')," +
        "('100958','SK630','Gudang Ayres')," +
        "('BB100673','SPANDEX VINTAGE','Gudang Ayres')," +
        "('BB93','TOPO BIRU','Gudang Ayres')," +
        "('BB92','TOPO HITAM','Gudang Ayres')," +
        "('BB91','TOPO MERAH','Gudang Ayres')," +
        "('BB340','TOPOGRAFH PUTIH JAGUARD','Gudang Ayres')," +
        "('100680','TRICOT SQUARE','Gudang Ayres')," +
        "('100926','VELVET','Gudang Ayres')," +
        "('BB100681','VICTORY PUTIH','Gudang Ayres')," +
        "('BB100667','WAFEL ABU TUA','Gudang Ayres')," +
        "('BB204','WAFEL TOSCA','Gudang Ayres')",
    ],
  },
  {
    // Bug: satuan barang tidak tersimpan (pilih 'kg' → balik 'pcs'). Kolom
    // barang.satuan aslinya ENUM('PCS','KILOGRAM','METER','ROLL','LUSIN'),
    // sedangkan form kirim nilai lowercase ('kg','roll','liter','meter',
    // 'pcs') yang di luar enum → MySQL non-strict meng-coerce ke '' →
    // tampil default 'pcs'. Ubah ke VARCHAR supaya nilai apa pun tersimpan
    // apa adanya. Nilai lama (PCS dll) tetap valid (ENUM→VARCHAR lossless).
    name: '071_barang_satuan_varchar',
    up: [
      "ALTER TABLE `barang` MODIFY COLUMN `satuan` VARCHAR(30) NULL DEFAULT 'pcs'",
    ],
  },
  {
    // Seed barang baru: kertas sublim, ASA DTF ink, tinta ASA sublim
    // (daftar dari operator gudang). Guarded per-row dengan NOT EXISTS
    // pada kode_barang supaya idempotent — kalau kode sudah ada (mis.
    // sudah di-input manual lewat form Data Barang), row itu di-skip.
    // letak default 'Gudang Ayres'; satuan/harga/tipe pakai default kolom.
    name: '072_seed_barang_sublim_tinta',
    up: [
      ...([
        ['100789', 'KERTAS ASA SUBLIMATION 125'],
        ['100963', 'KERTAS ASA SUBLIMATION 180 X 300, 65 GSM'],
        ['101001', 'KERTAS ASA SUBLIMATION 180 X 300, 85 GSM'],
        ['BB100788', 'KERTAS ASA SUBLIMATION 92'],
        ['115', 'KERTAS STICKY'],
        ['100957', 'ASA DTF SUBLIMATION INK BLACK'],
        ['100954', 'ASA DTF SUBLIMATION INK CYAN'],
        ['100955', 'ASA DTF SUBLIMATION INK MAGENTA'],
        ['100942', 'ASA DTF SUBLIMATION INK WHITE'],
        ['100956', 'ASA DTF SUBLIMATION INK YELLOW'],
        ['BB100774', 'TINTA ASA SUBLIMATION BLACK'],
        ['BB100771', 'TINTA ASA SUBLIMATION CYAN'],
        ['BB100772', 'TINTA ASA SUBLIMATION MAGENTA'],
        ['BB100773', 'TINTA ASA SUBLIMATION YELLOW'],
        ['BB100678', 'TINTA SUBLIM WARNA WARNI BARU'],
      ] as [string, string][]).map(([kode, nama]) =>
        "INSERT INTO `barang` (`kode_barang`, `nama`, `letak`) " +
        `SELECT '${kode}', '${nama.replace(/'/g, "''")}', 'Gudang Ayres' ` +
        `WHERE NOT EXISTS (SELECT 1 FROM \`barang\` WHERE \`kode_barang\` = '${kode}')`
      ),
    ],
  },
  {
    // Per-item "sudah dibeli" untuk formulir pembelian gudang. Finance
    // centang tiap barang yang sudah dibeli di Detail Formulir Pembelian.
    // Di sisi Gudang, kolom Notes menampilkan "Terbeli" (terbeli=1) atau
    // "Belum terbeli" (0). Default 0 = belum terbeli.
    name: '073_pembelian_bahan_item_terbeli',
    up: [
      "ALTER TABLE `pembelian_bahan_item` ADD COLUMN `terbeli` TINYINT(1) NOT NULL DEFAULT 0",
    ],
  },
  {
    // Menu Reseller baru (All Customer + Data Reseller + Grafik Reseller
    // dipindah keluar dari Analisa). Auto-grant 'Reseller' ke setiap role
    // yang sudah punya 'Analisa' supaya akses menu tidak hilang. Super
    // admin bypass via is_super_admin flag di route auth.
    name: '074_grant_reseller_menu',
    up: [
      "INSERT IGNORE INTO `role_menu_access` (`role_id`, `menu_name`) " +
        "SELECT DISTINCT `role_id`, 'Reseller' FROM `role_menu_access` " +
        "WHERE `menu_name` = 'Analisa'",
    ],
  },
  {
    // Tier paket manual untuk Laporan Deadline CS Order. Kalau nama paket
    // tidak terdeteksi otomatis sebagai STANDAR/KLASIK/PRO (mis. "JERSEY
    // HOME 26/27 FULL ADS", "AYRES BASIC JERSEY"), CS pilih tier lewat
    // dropdown → tersimpan di kolom ini → poin (qty x rate) ikut otomatis.
    // NULL = belum dipilih (paket & poin dikosongkan).
    name: '075_orders_deadline_paket_tier',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `deadline_paket_tier` VARCHAR(20) NULL",
    ],
  },
  {
    // Penjahit Borongan & CMT — input realisasi jahit per penjahit/WO, mirip
    // Line Jahit (penjahit internal) tapi per WO + nama penjahit, bukan per
    // customer. realisasi_json = snapshot qty per paket ({prefix_atasan,
    // prefix_celana: number}) supaya tidak perlu kolom per paket (paket
    // dinamis dari line_jahit_paket).
    name: '076_penjahit_borongan_cmt',
    up: [
      "CREATE TABLE IF NOT EXISTS `penjahit_borongan` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`nama_penjahit` VARCHAR(150) NOT NULL DEFAULT ''," +
        "`nama_wo` VARCHAR(150) NOT NULL DEFAULT ''," +
        "`realisasi_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_borongan_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `cmt` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`nama_penjahit` VARCHAR(150) NOT NULL DEFAULT ''," +
        "`nama_wo` VARCHAR(150) NOT NULL DEFAULT ''," +
        "`realisasi_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_cmt_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Progress Printing / Press / Cutting — input realisasi harian per customer,
    // struktur sama seperti Line Jahit (qty per paket) tapi target FLAT 340
    // poin/hari (bukan dari kedatangan penjahit). realisasi_json = snapshot qty
    // per paket ({prefix_atasan/celana: number}); paket dinamis dari
    // line_jahit_paket sehingga tidak perlu kolom per paket.
    name: '077_progress_printing_press_cutting',
    up: [
      "CREATE TABLE IF NOT EXISTS `progress_printing` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`realisasi_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_printing_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `progress_press` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`realisasi_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_press_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `progress_cutting` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`realisasi_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_cutting_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Progress Shipment — sama seperti Progress Printing/Press/Cutting (target
    // flat 340 poin/hari), tabel terpisah supaya datanya independen.
    name: '078_progress_shipment',
    up: [
      "CREATE TABLE IF NOT EXISTS `progress_shipment` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`realisasi_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_shipment_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Auto-save Rincian Order: snapshot form (JSON) disimpan berkala saat CS
    // mengisi, supaya kalau listrik mati sebelum klik Simpan datanya tidak
    // hilang. Di-restore saat modal dibuka, dihapus (NULL) setelah Simpan.
    name: '079_orders_rincian_draft',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `rincian_draft_json` TEXT NULL",
    ],
  },
  {
    // Auto-save Detail Ukuran Tim (WO2): snapshot rows + kolom (JSON) disimpan
    // berkala saat diisi, supaya kalau listrik mati sebelum Simpan Semua datanya
    // tidak hilang. Di-restore saat tab dibuka, dihapus setelah Simpan Semua.
    name: '080_work_orders_wo2_draft',
    up: [
      "ALTER TABLE `work_orders` ADD COLUMN `wo2_draft_json` LONGTEXT NULL",
    ],
  },
  {
    // Flag: layout kolom WO2 sudah pernah disimpan user dengan template baru.
    // 0 = legacy / belum pernah save → boleh auto-backfill kolom template wajib
    // (VAR SAMPING/KERAH/YOKS/TAGLINE/LIS CELANA) saat load.
    // 1 = user sudah save → hormati layout persis apa adanya; kolom yang
    // dihapus tetap hilang (tidak di-inject ulang). Di-set 1 di saveAll.
    name: '081_work_orders_wo2_kolom_ready',
    up: [
      "ALTER TABLE `work_orders` ADD COLUMN `wo2_kolom_ready` TINYINT NOT NULL DEFAULT 0",
    ],
  },
  {
    // Progress Steam & Finishing — 2 proses tambahan, struktur & target sama
    // dengan Progress Printing/Press/Cutting/Shipment (flat 340 poin/hari).
    // Urutan di Hasil Kerja Harian: Jahit → Steam → Finishing → Shipment.
    name: '082_progress_steam_finishing',
    up: [
      "CREATE TABLE IF NOT EXISTS `progress_steam` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`realisasi_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_steam_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `progress_finishing` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`realisasi_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_finishing_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Laporan PIC — laporan harian manual yang diisi PIC (4 jenis). Semua
    // field per jenis disimpan sebagai data_json biar fleksibel. Satu baris
    // per (jenis, tanggal) — unik, jadi save = upsert.
    name: '083_laporan_pic',
    up: [
      "CREATE TABLE IF NOT EXISTS `laporan_pic` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`jenis` VARCHAR(40) NOT NULL," +
        "`tanggal` DATE NOT NULL," +
        "`data_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "UNIQUE KEY `uk_laporan_pic` (`jenis`, `tanggal`)," +
        "KEY `idx_lpic_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Kolom keterangan untuk Progress Produksi (mis. dicetak di mesin apa) —
    // memudahkan monitoring & minta kekurangan. Idempotent (Duplicate column
    // di-skip oleh runner).
    name: '084_progress_keterangan',
    up: [
      "ALTER TABLE `progress_printing` ADD COLUMN `keterangan` TEXT NULL",
      "ALTER TABLE `progress_press` ADD COLUMN `keterangan` TEXT NULL",
      "ALTER TABLE `progress_cutting` ADD COLUMN `keterangan` TEXT NULL",
      "ALTER TABLE `progress_shipment` ADD COLUMN `keterangan` TEXT NULL",
      "ALTER TABLE `progress_steam` ADD COLUMN `keterangan` TEXT NULL",
      "ALTER TABLE `progress_finishing` ADD COLUMN `keterangan` TEXT NULL",
    ],
  },
  {
    // Pindah tahap Proofing tepat setelah Waiting List (permintaan user):
    // Waiting List(1) → Proofing(2) → Approval Design(3) → Approval Pattern(4)
    // → Approval WO(5) → dst (tidak berubah). Idempotent (UPDATE nilai tetap).
    name: '085_reorder_proofing_after_waiting',
    up: [
      "UPDATE `production_stages` SET `urutan` = 2 WHERE `nama` = 'Proofing'",
      "UPDATE `production_stages` SET `urutan` = 3 WHERE `nama` = 'Approval Design'",
      "UPDATE `production_stages` SET `urutan` = 4 WHERE `nama` = 'Approval Pattern'",
    ],
  },
  {
    // Kebutuhan team Press:
    //   • sudah_eksekusi — gulungan yang keluar press ditandai "sudah
    //     dieksekusi" oleh operator. Baris yang BELUM dieksekusi & sudah
    //     lewat 2 hari dari tanggalnya = lewat SLA (dipantau di banner).
    //   • urgensi — penanda Express/Urgent/Prioritas per baris (press sheet
    //     tidak ter-link ke order, jadi operator set manual). Kosong = normal.
    // Idempotent: Duplicate column di-skip runner.
    name: '086_progress_press_sla',
    up: [
      "ALTER TABLE `progress_press` ADD COLUMN `sudah_eksekusi` TINYINT NOT NULL DEFAULT 0",
      "ALTER TABLE `progress_press` ADD COLUMN `urgensi` VARCHAR(20) NULL",
    ],
  },
  {
    // Tabel Pendingan Press — catatan kendala operator (mesin rusak, reject
    // kekurangan bahan, problem lain saat proses). Status OPEN → SELESAI.
    name: '087_press_pendingan',
    up: [
      "CREATE TABLE IF NOT EXISTS `press_pendingan` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`kategori` VARCHAR(40) NOT NULL DEFAULT 'LAIN'," +
        "`catatan` TEXT NOT NULL," +
        "`status` VARCHAR(20) NOT NULL DEFAULT 'OPEN'," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`resolved_at` TIMESTAMP NULL," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_press_pendingan_status` (`status`)," +
        "KEY `idx_press_pendingan_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Kebutuhan Print & QC Cutting:
    //   • progress_printing.sudah_eksekusi — baris print yang sudah ditarik /
    //     dilanjutkan. Belum & lewat SLA 1 hari = tercecer (notif).
    //   • progress_cutting.posisi — PROSES (nunggu panel) → SIAP (komplit,
    //     siap jahit) → LANJUT (sudah didorong ke jahit). PROSES lewat SLA 1
    //     hari = tertahan; SIAP tapi belum LANJUT = dorong ke proses jahit.
    // Idempotent: Duplicate column di-skip runner.
    name: '088_print_cutting_ops',
    up: [
      "ALTER TABLE `progress_printing` ADD COLUMN `sudah_eksekusi` TINYINT NOT NULL DEFAULT 0",
      "ALTER TABLE `progress_cutting` ADD COLUMN `posisi` VARCHAR(20) NOT NULL DEFAULT 'PROSES'",
    ],
  },
  {
    // Role PIC per proses produksi. Tiap role punya akses menu granular
    // (hanya analisa/grafik proses yang dia pegang; lihat MENU_HREF_MAP +
    // visibleChildren di layout). Akun user + password TIDAK dibuat di sini
    // (kredensial tidak boleh masuk source) — admin membuat 4 user di
    // Setting → Users lalu memilih role yang sesuai:
    //   Vina   → role 'PIC Vina'   (Design/Proofing/Layout → Monitoring)
    //   Erick  → role 'PIC Erick'  (Deadline, Printing, Press)
    //   Amboss → role 'PIC Amboss' (Cutting, Sewing)
    //   Intan  → role 'PIC Intan'  (Finishing, Shipment)
    // Idempotent: INSERT ... WHERE NOT EXISTS.
    name: '089_pic_roles',
    up: (() => {
      const PICS = [
        { role: 'PIC Vina', desc: 'PIC SLA Design, Proofing, Layouting', menus: ['Dashboard', 'Monitoring Produksi'] },
        { role: 'PIC Erick', desc: 'PIC Deadline, Printing, Press', menus: ['Dashboard', 'Analisa Printing', 'Analisa Press', 'Laporan Deadline'] },
        { role: 'PIC Amboss', desc: 'PIC Cutting, Sewing', menus: ['Dashboard', 'Analisa Cutting', 'Analisa Sewing'] },
        { role: 'PIC Intan', desc: 'PIC Finishing, Shipment', menus: ['Dashboard', 'Analisa Finishing', 'Analisa Shipment'] },
      ];
      const esc = (s: string) => s.replace(/'/g, "''");
      const stmts: string[] = [];
      for (const p of PICS) {
        stmts.push(`INSERT INTO \`roles\` (\`nama\`,\`deskripsi\`,\`is_super_admin\`) SELECT '${esc(p.role)}','${esc(p.desc)}',0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM \`roles\` WHERE \`nama\`='${esc(p.role)}')`);
        for (const m of p.menus) {
          stmts.push(`INSERT INTO \`role_menu_access\` (\`role_id\`,\`menu_name\`) SELECT r.id,'${esc(m)}' FROM \`roles\` r WHERE r.nama='${esc(p.role)}' AND NOT EXISTS (SELECT 1 FROM \`role_menu_access\` a WHERE a.role_id=r.id AND a.menu_name='${esc(m)}')`);
        }
      }
      return stmts;
    })(),
  },
  {
    // Tambahan akses untuk role 'PIC Vina' (permintaan): Antrian Design (spt
    // designer), Produksi, dan Work Orders. Plus stage access Waiting List
    // sampai Approval Layout — jadi Vina hanya bisa approve/lanjutkan tahap
    // design/proofing/layouting, tidak sampai akhir. Idempotent.
    name: '090_pic_vina_extra_access',
    up: (() => {
      const menus = ['Antrian Design', 'Produksi', 'Work Orders'];
      const stages = ['Waiting List', 'Proofing', 'Approval Design', 'Approval Pattern', 'Approval WO', 'Printing Layout', 'Approval Layout'];
      const esc = (s: string) => s.replace(/'/g, "''");
      const stmts: string[] = [
        // Pastikan tabel role_stage_access ada (dibuat lazy oleh /api/roles).
        "CREATE TABLE IF NOT EXISTS `role_stage_access` (`id` INT UNSIGNED NOT NULL AUTO_INCREMENT, `role_id` INT UNSIGNED NOT NULL, `stage_id` INT UNSIGNED NOT NULL, PRIMARY KEY (`id`), KEY `fk_rsa_role` (`role_id`), KEY `fk_rsa_stage` (`stage_id`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      ];
      for (const m of menus) {
        stmts.push(`INSERT INTO \`role_menu_access\` (\`role_id\`,\`menu_name\`) SELECT r.id,'${esc(m)}' FROM \`roles\` r WHERE r.nama='PIC Vina' AND NOT EXISTS (SELECT 1 FROM \`role_menu_access\` a WHERE a.role_id=r.id AND a.menu_name='${esc(m)}')`);
      }
      const inList = stages.map(s => `'${esc(s)}'`).join(',');
      stmts.push(`INSERT INTO \`role_stage_access\` (\`role_id\`,\`stage_id\`) SELECT r.id, s.id FROM \`roles\` r JOIN \`production_stages\` s ON s.nama IN (${inList}) WHERE r.nama='PIC Vina' AND NOT EXISTS (SELECT 1 FROM \`role_stage_access\` a WHERE a.role_id=r.id AND a.stage_id=s.id)`);
      return stmts;
    })(),
  },
  {
    // Koreksi data 1 order (ORD932 — Muhammad Haarits Afiiq). tanggal_order-nya
    // salah keset ke Juni sehingga ke-hide oleh cutoff (HIDE_ORDERS_BEFORE =
    // 2026-07-13) dan tidak bisa diedit via UI. Set tanggal_order +
    // deadline_lock ke 2026-09-29 (permintaan) supaya order muncul kembali di
    // CS Order / Laporan Deadline dengan deadline yang benar. UPDATE idempotent.
    name: '091_fix_ord932_deadline',
    up: [
      "UPDATE `orders` SET `deadline_lock` = '2026-09-29', `tanggal_order` = '2026-09-29' WHERE `no_order` = 'ORD932'",
    ],
  },
  {
    // Shipment: penanda selesai + tanggalnya.
    //   finished_partial_at — di-set saat operator klik "Partial Finished" di
    //     Shipment; WO dikembalikan ke QC Final dan Packing. Deadline berhenti.
    //   finished_full_at    — di-set saat klik "Full Finished"; WO tetap di
    //     Shipment. Deadline berhenti.
    // Kalau salah satu terisi, warning "Lewat Deadline Final" tidak lagi
    // tampil (deadline dibekukan). Idempotent (Duplicate column di-skip).
    name: '092_wo_finished_shipment',
    up: [
      "ALTER TABLE `work_orders` ADD COLUMN `finished_partial_at` DATE NULL",
      "ALTER TABLE `work_orders` ADD COLUMN `finished_full_at` DATE NULL",
    ],
  },
  {
    // Tambah 2 tahap produksi setelah Proofing: 'ACC Proofing' lalu 'Revisi'
    // (linear: Proofing → ACC Proofing → Revisi → Approval Design). Sekaligus
    // menyelaraskan kolom urutan production_stages dengan urutan tab
    // (PROD_STAGES) supaya api.ts (yang sort by urutan) konsisten. Idempotent:
    // INSERT ... WHERE NOT EXISTS + UPDATE ke nilai tetap. Stage yang di-retire
    // (mis. QC Cutting active=0, tidak ada di daftar) tidak disentuh.
    name: '093_add_acc_proofing_revisi',
    up: (() => {
      const ORDER = [
        'Waiting List', 'Proofing', 'Approval Proofing', 'Revisi', 'Approval Design', 'Approval Pattern',
        'Approval WO', 'Printing Layout', 'Approval Layout', 'Printing Process', 'Sublim Press',
        'Fabric Cutting', 'QC Panel Process', 'Sewing', 'QC Jersey', 'Steam Jersey', 'Finishing',
        'QC Final dan Packing', 'Shipment',
      ];
      const esc = (s: string) => s.replace(/'/g, "''");
      const stmts: string[] = [];
      // Insert 2 stage baru (idempotent, pola sama migrasi 016).
      for (const nm of ['Approval Proofing', 'Revisi']) {
        const u = ORDER.indexOf(nm) + 1;
        stmts.push(`INSERT INTO \`production_stages\` (\`nama\`,\`urutan\`,\`active\`) SELECT '${esc(nm)}', ${u}, 1 WHERE NOT EXISTS (SELECT 1 FROM (SELECT * FROM \`production_stages\`) p WHERE p.\`nama\` = '${esc(nm)}')`);
      }
      // Selaraskan urutan semua tahap aktif dengan urutan tab.
      ORDER.forEach((nm, i) => {
        stmts.push(`UPDATE \`production_stages\` SET \`urutan\` = ${i + 1}, \`active\` = 1 WHERE \`nama\` = '${esc(nm)}'`);
      });
      // Beri akses 2 stage baru ke role PIC Vina (sudah punya Waiting List..
      // Approval Layout; Approval Proofing + Revisi masuk cakupan design/proofing).
      for (const nm of ['Approval Proofing', 'Revisi']) {
        stmts.push(`INSERT INTO \`role_stage_access\` (\`role_id\`,\`stage_id\`) SELECT r.id, s.id FROM \`roles\` r JOIN \`production_stages\` s ON s.nama = '${esc(nm)}' WHERE r.nama = 'PIC Vina' AND NOT EXISTS (SELECT 1 FROM \`role_stage_access\` a WHERE a.role_id = r.id AND a.stage_id = s.id)`);
      }
      return stmts;
    })(),
  },
  {
    // Rename tahap 'ACC Proofing' → 'Approval Proofing' (permintaan). Untuk DB
    // yang sudah menjalankan 093 dengan nama lama; id stage tidak berubah jadi
    // role_stage_access + wo_progress tetap valid. Idempotent (kalau sudah
    // bernama Approval Proofing, UPDATE 0 baris).
    name: '094_rename_acc_to_approval_proofing',
    up: [
      "UPDATE `production_stages` SET `nama` = 'Approval Proofing' WHERE `nama` = 'ACC Proofing'",
    ],
  },
  {
    // Backfill: reject lama yang WO-nya sudah maju melewati stage reject (atau
    // WO sudah SELESAI) dianggap revisinya sudah kelar → set RESOLVED supaya
    // hilang dari Tracking Reject. Ke depan, resolve dilakukan otomatis saat
    // WO klik Selesai & Lanjut dari stage-nya (produksi/page.tsx). Idempotent
    // (row RESOLVED/CANCELLED di-skip).
    name: '095_resolve_stale_rejects',
    up: [
      "UPDATE `stage_rejects` sr " +
        "JOIN `work_orders` w ON w.id = sr.work_order_id " +
        "JOIN `production_stages` rs ON rs.id = sr.stage_id " +
        "LEFT JOIN `production_stages` cs ON cs.id = w.current_stage_id " +
        "SET sr.status = 'RESOLVED', sr.resolved_at = COALESCE(sr.resolved_at, NOW()) " +
        "WHERE sr.status NOT IN ('RESOLVED','CANCELLED') " +
        "AND (UPPER(w.status) = 'SELESAI' OR (cs.urutan IS NOT NULL AND cs.urutan > rs.urutan))",
    ],
  },
  {
    // Tambahan halaman Progress Produksi:
    //   progress_layouting — sama seperti Printing/Press (paket qty + poin,
    //     disimpan sebagai realisasi_json).
    //   progress_proofing & progress_design — sederhana: hanya tanggal,
    //     customer, qty (tanpa poin / breakdown paket).
    name: '096_progress_layouting_proofing_design',
    up: [
      "CREATE TABLE IF NOT EXISTS `progress_layouting` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`realisasi_json` TEXT NULL," +
        "`keterangan` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_layouting_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `progress_proofing` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`qty` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_proofing_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `progress_design` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`qty` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_design_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Progress Materi Finishing — sederhana (tanggal/customer/qty), sama
    // seperti Proofing/Design. Ditempatkan di atas Progress Finishing.
    name: '097_progress_materi_finishing',
    up: [
      "CREATE TABLE IF NOT EXISTS `progress_materi_finishing` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`tanggal` DATE NOT NULL," +
        "`customer` VARCHAR(200) NOT NULL DEFAULT ''," +
        "`qty` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_materi_finishing_tanggal` (`tanggal`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Kolom keterangan (dropdown status revisi) untuk Progress Design &
    // Proofing: Desain Awal / Revisi 1-3 / Revisi Tambahan. Idempotent.
    name: '098_progress_design_proofing_keterangan',
    up: [
      "ALTER TABLE `progress_proofing` ADD COLUMN `keterangan` VARCHAR(50) NULL",
      "ALTER TABLE `progress_design` ADD COLUMN `keterangan` VARCHAR(50) NULL",
    ],
  },
  {
    // Role akun baru (permintaan). Akun user + password dibuat admin di
    // Setting -> Users (kredensial tidak boleh masuk source); pilih role yang
    // sesuai. Idempotent. Role_stage_access membatasi stage yang bisa
    // di-approve di board Produksi.
    //   Layouter      : Produksi (Printing Layout + Approval Layout), Work
    //                   Orders, Progress Produksi  -> 3 user
    //   Proofing      : Produksi (Proofing), Progress Produksi            -> 1 user
    //   Designer Solo : Antrian Design, Progress Produksi                 -> 1 user
    name: '099_roles_layouter_proofing_designer',
    up: (() => {
      const ROLES = [
        { role: 'Layouter', desc: 'Produksi (Printing Layout, Approval Layout), Work Orders, Progress Produksi', menus: ['Dashboard', 'Produksi', 'Work Orders', 'Progress Produksi'], stages: ['Printing Layout', 'Approval Layout'] },
        { role: 'Proofing', desc: 'Produksi (Proofing), Progress Produksi', menus: ['Dashboard', 'Produksi', 'Progress Produksi'], stages: ['Proofing'] },
        { role: 'Designer Solo', desc: 'Antrian Design, Progress Produksi', menus: ['Dashboard', 'Antrian Design', 'Progress Produksi'], stages: [] as string[] },
      ];
      const esc = (s: string) => s.replace(/'/g, "''");
      const stmts: string[] = [
        "CREATE TABLE IF NOT EXISTS `role_stage_access` (`id` INT UNSIGNED NOT NULL AUTO_INCREMENT, `role_id` INT UNSIGNED NOT NULL, `stage_id` INT UNSIGNED NOT NULL, PRIMARY KEY (`id`), KEY `fk_rsa_role` (`role_id`), KEY `fk_rsa_stage` (`stage_id`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      ];
      for (const r of ROLES) {
        stmts.push(`INSERT INTO \`roles\` (\`nama\`,\`deskripsi\`,\`is_super_admin\`) SELECT '${esc(r.role)}','${esc(r.desc)}',0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM \`roles\` WHERE \`nama\`='${esc(r.role)}')`);
        for (const m of r.menus) {
          stmts.push(`INSERT INTO \`role_menu_access\` (\`role_id\`,\`menu_name\`) SELECT ro.id,'${esc(m)}' FROM \`roles\` ro WHERE ro.nama='${esc(r.role)}' AND NOT EXISTS (SELECT 1 FROM \`role_menu_access\` a WHERE a.role_id=ro.id AND a.menu_name='${esc(m)}')`);
        }
        if (r.stages.length) {
          const inList = r.stages.map(s => `'${esc(s)}'`).join(',');
          stmts.push(`INSERT INTO \`role_stage_access\` (\`role_id\`,\`stage_id\`) SELECT ro.id, s.id FROM \`roles\` ro JOIN \`production_stages\` s ON s.nama IN (${inList}) WHERE ro.nama='${esc(r.role)}' AND NOT EXISTS (SELECT 1 FROM \`role_stage_access\` a WHERE a.role_id=ro.id AND a.stage_id=s.id)`);
        }
      }
      return stmts;
    })(),
  },
  {
    // Kolom input_by — nama/akun yang menginput baris (diisi otomatis saat
    // tambah baris). Dipakai terutama di Progress Design & Layouting, tapi
    // ditambahkan ke semua tabel progress biar seragam & tidak gagal insert.
    // Idempotent (Duplicate column di-skip runner).
    name: '100_progress_input_by',
    up: [
      'progress_printing', 'progress_press', 'progress_cutting', 'progress_steam',
      'progress_finishing', 'progress_shipment', 'progress_layouting',
      'progress_design', 'progress_proofing', 'progress_materi_finishing',
    ].map(t => `ALTER TABLE \`${t}\` ADD COLUMN \`input_by\` VARCHAR(100) NULL`),
  },
  {
    // WO view-only untuk role Layouter: boleh lihat + Download, tidak boleh
    // membuat/edit/hapus. Pakai penanda NEGATIF ('Work Orders View Only') yang
    // hanya diberikan ke role 'Layouter' — supaya role editor lain tidak
    // ter-regress jadi read-only hanya karena session lama belum punya flag
    // baru. UI: canEditWO = isSuperAdmin || !menuAccess.includes('Work Orders
    // View Only'). Idempotent.
    name: '101_wo_view_only_layouter',
    up: [
      "INSERT INTO `role_menu_access` (`role_id`,`menu_name`) " +
        "SELECT r.id, 'Work Orders View Only' FROM `roles` r " +
        "WHERE r.nama = 'Layouter' " +
        "AND NOT EXISTS (SELECT 1 FROM `role_menu_access` x WHERE x.role_id = r.id AND x.menu_name = 'Work Orders View Only')",
    ],
  },
  {
    // Tracking finance "Pekerjaan Pesanan" → "Finalisasi".
    // Satu baris per WO (UNIQUE work_order_id). Sumber data: wo_pengeluaran
    // (Real Pengeluaran Bahan dari gudang). Alur:
    //   - WO yang punya wo_pengeluaran & belum finalized → menu "Pekerjaan
    //     Pesanan". Finance klik checklist (tanda sudah input ke Accurate):
    //     revisi_count++, catat di checklist_json, finalized=1, simpan
    //     pengeluaran_sig = signature kuantitas saat itu → WO pindah ke
    //     "Finalisasi Pekerjaan Pesanan".
    //   - Kalau gudang mengubah kuantitas pengeluaran (sig berubah) untuk WO
    //     yang sudah finalized → otomatis finalized=0 (lihat save-pengeluaran)
    //     → WO balik ke "Pekerjaan Pesanan" untuk disesuaikan lagi.
    // revisi_count = berapa kali finance checklist (= berapa kali direvisi+input).
    name: '102_wo_finance_tracking',
    up: [
      "CREATE TABLE IF NOT EXISTS `wo_finance` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`work_order_id` INT UNSIGNED NOT NULL," +
        "`finalized` TINYINT(1) NOT NULL DEFAULT 0," +
        "`revisi_count` INT NOT NULL DEFAULT 0," +
        "`checklist_json` TEXT NULL," +
        "`pengeluaran_sig` VARCHAR(64) NULL," +
        "`finalized_at` TIMESTAMP NULL DEFAULT NULL," +
        "`finalized_by` VARCHAR(100) NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "UNIQUE KEY `uniq_finance_wo` (`work_order_id`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Role baru (permintaan). Akun user + password dibuat admin di Setting →
    // Users (kredensial tidak boleh masuk source); pilih role yang sesuai.
    //   Merchandiser   : Antrian Design, CS Selling, CS Order, Produksi
    //                    (akses penuh board — view-only belum dikunci),
    //                    Progress Produksi (semua halaman).
    //   Leader Produksi: Produksi (akses penuh board), Monitoring Produksi,
    //                    Progress Produksi hanya Layouting→Printing→Press→
    //                    Cutting (lewat key granular 'Progress <nama>').
    // stages kosong = akses penuh board Produksi (produksi/page.tsx: stageAccess
    // kosong → isFullAccess). Idempotent (reuse pola migration 099).
    name: '103_roles_merchandiser_leader_produksi',
    up: (() => {
      const ROLES = [
        { role: 'Merchandiser', desc: 'Antrian Design, CS Selling, CS Order, Produksi (view), Progress Produksi', menus: ['Dashboard', 'Antrian Design', 'CS Selling', 'CS Order', 'Produksi', 'Progress Produksi'], stages: [] as string[] },
        { role: 'Leader Produksi', desc: 'Produksi, Monitoring Produksi, Progress Produksi (Layouting–Cutting)', menus: ['Dashboard', 'Produksi', 'Monitoring Produksi', 'Progress Layouting', 'Progress Printing', 'Progress Press', 'Progress Cutting'], stages: [] as string[] },
      ];
      const esc = (s: string) => s.replace(/'/g, "''");
      const stmts: string[] = [];
      for (const r of ROLES) {
        stmts.push(`INSERT INTO \`roles\` (\`nama\`,\`deskripsi\`,\`is_super_admin\`) SELECT '${esc(r.role)}','${esc(r.desc)}',0 FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM \`roles\` WHERE \`nama\`='${esc(r.role)}')`);
        for (const m of r.menus) {
          stmts.push(`INSERT INTO \`role_menu_access\` (\`role_id\`,\`menu_name\`) SELECT ro.id,'${esc(m)}' FROM \`roles\` ro WHERE ro.nama='${esc(r.role)}' AND NOT EXISTS (SELECT 1 FROM \`role_menu_access\` a WHERE a.role_id=ro.id AND a.menu_name='${esc(m)}')`);
        }
        if (r.stages.length) {
          const inList = r.stages.map(s => `'${esc(s)}'`).join(',');
          stmts.push(`INSERT INTO \`role_stage_access\` (\`role_id\`,\`stage_id\`) SELECT ro.id, s.id FROM \`roles\` ro JOIN \`production_stages\` s ON s.nama IN (${inList}) WHERE ro.nama='${esc(r.role)}' AND NOT EXISTS (SELECT 1 FROM \`role_stage_access\` a WHERE a.role_id=ro.id AND a.stage_id=s.id)`);
        }
      }
      return stmts;
    })(),
  },
  {
    // Detail Bahan di Rincian Order (pembayaran modal). Disimpan sebagai JSON
    // array [{bagian, bahan}] di kolom orders.detail_bahan_json. Struktur meniru
    // Detail Bahan di WO 1 (bagian + bahan dari master barang), tapi di level
    // ORDER (sebelum WO dibuat). NB/note tetap di kolom orders.keterangan.
    // Idempotent (Duplicate column di-skip runner).
    name: '104_orders_detail_bahan_json',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `detail_bahan_json` LONGTEXT NULL",
    ],
  },
  {
    // JOB TICKET (handover CS → Produksi). Dokumen terpisah dari Rincian Order.
    // Bagian A (Data Order) terisi otomatis dari order; Bagian B (Detail Design)
    // & C (Rincian Size) diinput, disimpan JSON di orders.job_ticket_json
    // ({ picCs, tglDesignFix, detailDesign{...}, sizes[{size,pendek,panjang}] }).
    // Idempotent (Duplicate column di-skip runner).
    name: '105_orders_job_ticket_json',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `job_ticket_json` LONGTEXT NULL",
    ],
  },
  {
    // Stok minimal per barang. Kalau qty <= stok_minimal, barang dianggap
    // menipis/habis dan muncul di notifikasi Overview Gudang. 0 = belum diset
    // (jatuh ke ambang default global di UI).
    name: '106_barang_stok_minimal',
    up: [
      "ALTER TABLE `barang` ADD COLUMN `stok_minimal` INT NOT NULL DEFAULT 0",
    ],
  },
  {
    // Tanggal real pengeluaran bahan — gudang kadang input tidak real-time,
    // jadi boleh set tanggal pemakaian sendiri. NULL = pakai created_at
    // (perilaku lama). Dipakai juga sebagai created_at stok_adjustment.
    name: '107_wo_pengeluaran_tanggal',
    up: [
      "ALTER TABLE `wo_pengeluaran` ADD COLUMN `tanggal` DATE NULL",
    ],
  },
  {
    // Stok bisa pecahan (mis. 0.5 kg). Sebelumnya qty/selisih bertipe INT
    // sehingga penambahan < 1 (0.5 kg) terpotong jadi 0 dan stok tidak
    // bertambah. Lebarkan ke DECIMAL(12,2) biar pecahan tersimpan.
    name: '108_stok_decimal_qty',
    up: [
      "ALTER TABLE `stok` MODIFY COLUMN `qty` DECIMAL(12,2) NOT NULL DEFAULT 0",
      "ALTER TABLE `stok_adjustment` MODIFY COLUMN `qty_sebelum` DECIMAL(12,2) NOT NULL DEFAULT 0",
      "ALTER TABLE `stok_adjustment` MODIFY COLUMN `qty_sesudah` DECIMAL(12,2) NOT NULL DEFAULT 0",
      "ALTER TABLE `stok_adjustment` MODIFY COLUMN `selisih` DECIMAL(12,2) NOT NULL DEFAULT 0",
    ],
  },
  {
    // Tracker Merchandiser (dari Tracker-Merchandiser-AYRES.xlsx) — 3 tabel:
    //   merch_design     : sheet 1 Design (1 baris per customer DP Design).
    //   merch_proofing   : sheet 2 Proofing (per No. Order).
    //   merch_job_ticket : sheet 3 Job Ticket (1 record per No. Order).
    // Kolom tanggal pakai VARCHAR(10) 'YYYY-MM-DD' supaya tidak kena konversi
    // Date/zona waktu driver MySQL (semua hitungan rumus di JS). Kolom otomatis
    // (status, jumlah revisi, hari, menunggu, KPI) TIDAK disimpan — dihitung di
    // lib/merchandiser.ts. Sheet 4 Ringkasan murni agregasi runtime.
    name: '109_merchandiser_tracker',
    up: [
      "CREATE TABLE IF NOT EXISTS `merch_design` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`no_order` VARCHAR(100) NOT NULL DEFAULT ''," +
        "`tgl_dp_design` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`nama_customer` VARCHAR(255) NOT NULL DEFAULT ''," +
        "`no_wa` VARCHAR(50) NOT NULL DEFAULT ''," +
        "`pic_cs` VARCHAR(100) NOT NULL DEFAULT ''," +
        "`desainer` VARCHAR(100) NOT NULL DEFAULT ''," +
        "`design_awal_kirim` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`design_awal_feedback` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev1_kirim` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev1_feedback` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev2_kirim` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev2_feedback` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev3_kirim` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev3_feedback` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`design_fix` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`info_dp_produksi_kirim` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`dp_produksi_diterima` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`data_detail_lengkap` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`catatan` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_merch_design_no_order` (`no_order`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `merch_proofing` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`no_order` VARCHAR(100) NOT NULL DEFAULT ''," +
        "`proofing_kirim` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`proofing_feedback` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev1_kirim` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev1_feedback` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev2_kirim` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev2_feedback` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev3_kirim` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`rev3_feedback` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`proofing_fix` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`data_approve` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`job_ticket_ppic` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`catatan` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_merch_proofing_no_order` (`no_order`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `merch_job_ticket` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`no_order` VARCHAR(100) NOT NULL," +
        "`tgl_kirim_dijanjikan` VARCHAR(10) NOT NULL DEFAULT ''," +
        "`model` VARCHAR(255) NOT NULL DEFAULT ''," +
        "`jenis_bahan` VARCHAR(255) NOT NULL DEFAULT ''," +
        "`kerah` VARCHAR(255) NOT NULL DEFAULT ''," +
        "`lengan` VARCHAR(255) NOT NULL DEFAULT ''," +
        "`warna_utama` VARCHAR(255) NOT NULL DEFAULT ''," +
        "`logo_sponsor` TEXT NULL," +
        "`font_nama_nomor` VARCHAR(255) NOT NULL DEFAULT ''," +
        "`link_design_fix` TEXT NULL," +
        "`link_proofing_fix` TEXT NULL," +
        "`catatan_proofing` TEXT NULL," +
        "`size_json` TEXT NULL," +
        "`nama_nomor_json` LONGTEXT NULL," +
        "`serah_json` TEXT NULL," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "UNIQUE KEY `uk_merch_jt_no_order` (`no_order`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      // Beri akses menu 'Merchandiser' ke role Merchandiser.
      "INSERT IGNORE INTO `role_menu_access` (`role_id`, `menu_name`) " +
        "SELECT `id`, 'Merchandiser' FROM `roles` WHERE `nama` = 'Merchandiser'",
    ],
  },
  {
    // Tanggal bukti TF DP PRODUKSI di-upload CS Order (orders.dp_produksi_bukti_at,
    // 'YYYY-MM-DD' WIB). Dipakai sebagai "DP Produksi Diterima" di tracker
    // Merchandiser. Sebelumnya dipakai finance_approved_at, tapi kolom itu
    // dipakai bersama approval DP DESAIN (dan tidak berubah saat bukti DP
    // produksi di-upload bila order sudah APPROVED), sehingga salah (ketukar
    // tanggal DP desain). Backfill dari created_at pembayaran dp_produksi
    // (perkiraan terbaik untuk data lama); input baru diisi akurat di
    // halaman Bukti Pembayaran.
    name: '110_orders_dp_produksi_bukti_at',
    up: [
      "ALTER TABLE `orders` ADD COLUMN `dp_produksi_bukti_at` VARCHAR(10) NOT NULL DEFAULT ''",
      "UPDATE `orders` o " +
        "JOIN (SELECT `order_id`, MIN(`created_at`) AS first_at FROM `order_payments` WHERE `tipe` = 'dp_produksi' GROUP BY `order_id`) p ON p.`order_id` = o.`id` " +
        "SET o.`dp_produksi_bukti_at` = DATE_FORMAT(p.first_at, '%Y-%m-%d') " +
        "WHERE o.`bukti_uploaded` = 1 AND o.`dp_produksi_bukti_at` = ''",
    ],
  },
  {
    // Jadwal PPIC MANUAL. Vina (PPIC) bikin batch sendiri lalu masukin
    // customer (dipilih dari CS Order/WO) per batch.
    //   ppic_batch       : batch yang dibuat PPIC (nama + tanggal opsional).
    //   ppic_batch_item  : customer dalam batch. Tanggal proses awal
    //     (layout/print/press/cutting/sewing) DIINPUT MANUAL di sini —
    //     TIDAK menyentuh wo_progress (ini sheet perencanaan, bukan tracking).
    //     Kolom FINISHING & SHIPMENT READY + status LOCK TIDAK disimpan di sini;
    //     dihitung runtime dari Laporan Progress (steam→finishing,
    //     finishing→shipment, shipment→lock) by nama customer.
    //   wo_id/order_id   : referensi WO asal (buat recompute qty/paket live).
    // FK ON DELETE CASCADE: hapus batch → item ikut terhapus.
    name: '111_ppic_jadwal_manual',
    up: [
      "CREATE TABLE IF NOT EXISTS `ppic_batch` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`nama` VARCHAR(255) NOT NULL DEFAULT ''," +
        "`tanggal` DATE NULL," +
        "`urutan` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
      "CREATE TABLE IF NOT EXISTS `ppic_batch_item` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`batch_id` INT UNSIGNED NOT NULL," +
        "`wo_id` INT UNSIGNED NULL," +
        "`order_id` INT UNSIGNED NULL," +
        "`customer_nama` VARCHAR(255) NOT NULL DEFAULT ''," +
        "`paket` VARCHAR(255) NULL," +
        "`qty` INT NULL," +
        "`tgl_layout` DATE NULL," +
        "`tgl_print` DATE NULL," +
        "`tgl_press` DATE NULL," +
        "`tgl_cutting` DATE NULL," +
        "`tgl_sewing` DATE NULL," +
        "`urutan` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "KEY `idx_ppic_item_batch` (`batch_id`)," +
        "CONSTRAINT `fk_ppic_item_batch` FOREIGN KEY (`batch_id`) REFERENCES `ppic_batch` (`id`) ON DELETE CASCADE" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Split tahap gabungan 'QC Final dan Packing' jadi 3 tahap:
    //   QC Final  → Packing → Barang Jadi - Siap Kirim → Shipment
    // 'Barang Jadi - Siap Kirim' = WO sudah jadi tapi belum dikirim
    // (biar customer tidak nanya). QC Final tetap stage keputusan pass/fail
    // (REJECT) + tetap jadi stage sebelum Shipment yang memicu pelunasan.
    //
    // Idempotent: rename 0 baris kalau sudah 'QC Final'; INSERT pakai NOT
    // EXISTS; renumber ke nilai tetap; backfill wo_progress pakai NOT EXISTS.
    //
    // Backfill AMAN (tanpa regresi): WO yang tahap gabungannya sudah SELESAI
    // → Packing + Barang Jadi ikut SELESAI (pakai completed_at lama supaya
    // laporan harian tetap akurat). Shipment & current_stage_id WO lama TIDAK
    // disentuh — WO in-flight tetap di posisinya. WO baru otomatis dapat 3
    // tahap sebagai stop nyata lewat alur pembuatan WO (buat wo_progress BELUM
    // untuk semua production_stages aktif).
    name: '112_split_qc_final_packing',
    up: [
      // 1. Rename tahap gabungan → 'QC Final' (id, wo_progress, current_stage_id tetap).
      "UPDATE `production_stages` SET `nama` = 'QC Final' WHERE `nama` = 'QC Final dan Packing'",
      // 2. Insert 2 tahap baru (idempotent, pola migrasi 016).
      "INSERT INTO `production_stages` (`nama`, `urutan`, `active`) SELECT 'Packing', 190, 1 WHERE NOT EXISTS (SELECT 1 FROM (SELECT * FROM `production_stages`) p WHERE p.`nama` = 'Packing')",
      "INSERT INTO `production_stages` (`nama`, `urutan`, `active`) SELECT 'Barang Jadi - Siap Kirim', 191, 1 WHERE NOT EXISTS (SELECT 1 FROM (SELECT * FROM `production_stages`) p WHERE p.`nama` = 'Barang Jadi - Siap Kirim')",
      // 3. Renumber semua tahap aktif ke urutan kanonik (deterministic).
      "UPDATE `production_stages` SET `urutan` = 1,  `active` = 1 WHERE `nama` = 'Waiting List'",
      "UPDATE `production_stages` SET `urutan` = 2,  `active` = 1 WHERE `nama` = 'Proofing'",
      "UPDATE `production_stages` SET `urutan` = 3,  `active` = 1 WHERE `nama` = 'Approval Proofing'",
      "UPDATE `production_stages` SET `urutan` = 4,  `active` = 1 WHERE `nama` = 'Revisi'",
      "UPDATE `production_stages` SET `urutan` = 5,  `active` = 1 WHERE `nama` = 'Approval Design'",
      "UPDATE `production_stages` SET `urutan` = 6,  `active` = 1 WHERE `nama` = 'Approval Pattern'",
      "UPDATE `production_stages` SET `urutan` = 7,  `active` = 1 WHERE `nama` = 'Approval WO'",
      "UPDATE `production_stages` SET `urutan` = 8,  `active` = 1 WHERE `nama` = 'Printing Layout'",
      "UPDATE `production_stages` SET `urutan` = 9,  `active` = 1 WHERE `nama` = 'Approval Layout'",
      "UPDATE `production_stages` SET `urutan` = 10, `active` = 1 WHERE `nama` = 'Printing Process'",
      "UPDATE `production_stages` SET `urutan` = 11, `active` = 1 WHERE `nama` = 'Sublim Press'",
      "UPDATE `production_stages` SET `urutan` = 12, `active` = 1 WHERE `nama` = 'Fabric Cutting'",
      "UPDATE `production_stages` SET `urutan` = 13, `active` = 1 WHERE `nama` = 'QC Panel Process'",
      "UPDATE `production_stages` SET `urutan` = 14, `active` = 1 WHERE `nama` = 'Sewing'",
      "UPDATE `production_stages` SET `urutan` = 15, `active` = 1 WHERE `nama` = 'QC Jersey'",
      "UPDATE `production_stages` SET `urutan` = 16, `active` = 1 WHERE `nama` = 'Steam Jersey'",
      "UPDATE `production_stages` SET `urutan` = 17, `active` = 1 WHERE `nama` = 'Finishing'",
      "UPDATE `production_stages` SET `urutan` = 18, `active` = 1 WHERE `nama` = 'QC Final'",
      "UPDATE `production_stages` SET `urutan` = 19, `active` = 1 WHERE `nama` = 'Packing'",
      "UPDATE `production_stages` SET `urutan` = 20, `active` = 1 WHERE `nama` = 'Barang Jadi - Siap Kirim'",
      "UPDATE `production_stages` SET `urutan` = 21, `active` = 1 WHERE `nama` = 'Shipment'",
      // 4. Beri akses 2 tahap baru ke role yang sudah punya QC Final (pass akses sama).
      "INSERT INTO `role_stage_access` (`role_id`, `stage_id`) SELECT a.`role_id`, ps.`id` FROM `role_stage_access` a JOIN `production_stages` qf ON qf.`id` = a.`stage_id` AND qf.`nama` = 'QC Final' JOIN `production_stages` ps ON ps.`nama` = 'Packing' WHERE NOT EXISTS (SELECT 1 FROM `role_stage_access` x WHERE x.`role_id` = a.`role_id` AND x.`stage_id` = ps.`id`)",
      "INSERT INTO `role_stage_access` (`role_id`, `stage_id`) SELECT a.`role_id`, ps.`id` FROM `role_stage_access` a JOIN `production_stages` qf ON qf.`id` = a.`stage_id` AND qf.`nama` = 'QC Final' JOIN `production_stages` ps ON ps.`nama` = 'Barang Jadi - Siap Kirim' WHERE NOT EXISTS (SELECT 1 FROM `role_stage_access` x WHERE x.`role_id` = a.`role_id` AND x.`stage_id` = ps.`id`)",
      // 5. Backfill wo_progress: buat baris BELUM untuk 2 tahap baru di tiap WO.
      "INSERT INTO `wo_progress` (`work_order_id`, `stage_id`, `status`) SELECT w.`id`, ps.`id`, 'BELUM' FROM `work_orders` w JOIN `production_stages` ps ON ps.`nama` = 'Packing' WHERE NOT EXISTS (SELECT 1 FROM `wo_progress` x WHERE x.`work_order_id` = w.`id` AND x.`stage_id` = ps.`id`)",
      "INSERT INTO `wo_progress` (`work_order_id`, `stage_id`, `status`) SELECT w.`id`, ps.`id`, 'BELUM' FROM `work_orders` w JOIN `production_stages` ps ON ps.`nama` = 'Barang Jadi - Siap Kirim' WHERE NOT EXISTS (SELECT 1 FROM `wo_progress` x WHERE x.`work_order_id` = w.`id` AND x.`stage_id` = ps.`id`)",
      // 6. WO yang QC Final (tahap gabungan lama) sudah SELESAI → 2 tahap baru
      //    ikut SELESAI, pakai completed_at QC Final. Tanpa sentuh Shipment.
      "UPDATE `wo_progress` pkp JOIN `production_stages` pk ON pk.`id` = pkp.`stage_id` AND pk.`nama` = 'Packing' JOIN `wo_progress` qfp ON qfp.`work_order_id` = pkp.`work_order_id` JOIN `production_stages` qf ON qf.`id` = qfp.`stage_id` AND qf.`nama` = 'QC Final' SET pkp.`status` = 'SELESAI', pkp.`started_at` = IFNULL(pkp.`started_at`, qfp.`completed_at`), pkp.`completed_at` = IFNULL(pkp.`completed_at`, qfp.`completed_at`) WHERE qfp.`status` = 'SELESAI' AND pkp.`status` = 'BELUM'",
      "UPDATE `wo_progress` bjp JOIN `production_stages` bj ON bj.`id` = bjp.`stage_id` AND bj.`nama` = 'Barang Jadi - Siap Kirim' JOIN `wo_progress` qfp ON qfp.`work_order_id` = bjp.`work_order_id` JOIN `production_stages` qf ON qf.`id` = qfp.`stage_id` AND qf.`nama` = 'QC Final' SET bjp.`status` = 'SELESAI', bjp.`started_at` = IFNULL(bjp.`started_at`, qfp.`completed_at`), bjp.`completed_at` = IFNULL(bjp.`completed_at`, qfp.`completed_at`) WHERE qfp.`status` = 'SELESAI' AND bjp.`status` = 'BELUM'",
    ],
  },
  {
    // Jadwal PPIC: FINISHING & SHIPMENT READY jadi kolom MANUAL — admin PPIC
    // isi tanggalnya sendiri (klik tanggal), bukan lagi auto dari Laporan
    // Progress Steam/Finishing. Tambah 2 kolom tanggal di ppic_batch_item
    // sejajar tgl_layout..tgl_sewing. Idempotent (Duplicate column = benign).
    name: '113_ppic_item_finishing_shipment',
    up: [
      "ALTER TABLE `ppic_batch_item` ADD COLUMN `tgl_finishing` DATE NULL AFTER `tgl_sewing`",
      "ALTER TABLE `ppic_batch_item` ADD COLUMN `tgl_shipment` DATE NULL AFTER `tgl_finishing`",
    ],
  },
  {
    // Jadwal PPIC: SEWING & FINISHING pakai RANGE tanggal (mulai–selesai), jadi
    // butuh kolom tanggal AKHIR. tgl_sewing/tgl_finishing = tanggal MULAI,
    // *_end = tanggal SELESAI. Idempotent (Duplicate column = benign).
    name: '114_ppic_item_sewing_finishing_range',
    up: [
      "ALTER TABLE `ppic_batch_item` ADD COLUMN `tgl_sewing_end` DATE NULL AFTER `tgl_sewing`",
      "ALTER TABLE `ppic_batch_item` ADD COLUMN `tgl_finishing_end` DATE NULL AFTER `tgl_finishing`",
    ],
  },
  {
    // Follow-up customer (Kontak Customer / all-customer). Dicatat tiap kali
    // customer di-broadcast/di-follow-up supaya bisa dijadwalkan follow-up
    // berikutnya. Keyed by nomor WA ter-normalisasi (62xxxx) — UNIQUE, jadi
    // upsert (1 baris per nomor). Tidak menyentuh tabel orders/customers.
    name: '115_customer_followup',
    up: [
      "CREATE TABLE IF NOT EXISTS `customer_followup` (" +
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT," +
        "`phone` VARCHAR(32) NOT NULL," +
        "`customer_nama` VARCHAR(255) NULL," +
        "`last_followup_at` DATE NULL," +
        "`next_followup_at` DATE NULL," +
        "`note` TEXT NULL," +
        "`fu_count` INT NOT NULL DEFAULT 0," +
        "`created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP," +
        "`updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP," +
        "PRIMARY KEY (`id`)," +
        "UNIQUE KEY `uniq_fu_phone` (`phone`)," +
        "KEY `idx_fu_next` (`next_followup_at`)" +
      ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci",
    ],
  },
  {
    // Label prospek customer (cold/warm/hot) — nempel per nomor WA
    // (customer_followup di-keyed by phone), jadi sinkron di CS Selling &
    // All Customer. Idempotent (Duplicate column = benign).
    name: '116_customer_followup_temperatur',
    up: [
      "ALTER TABLE `customer_followup` ADD COLUMN `temperatur` VARCHAR(10) NULL AFTER `customer_nama`",
    ],
  },
  {
    // Tambah master barang "BRAZIL PUTIH CELANA" — kain celana printing dibuat
    // penamaan sendiri biar tidak tercampur dgn "BRAZIL PUTIH FINISH/NYARUNG"
    // saat hitung yield. Stok fisiknya tetap BRAZIL PUTIH (lihat alias di
    // app/api/wo/deduct-stok/route.ts), jadi penyelesaian Fabric Cutting tidak
    // ke-blok. Idempotent: hanya insert kalau belum ada.
    name: '117_barang_brazil_putih_celana',
    up: [
      "INSERT INTO `barang` (`kode_barang`, `nama`, `letak`) " +
        "SELECT 'BB50C', 'BRAZIL PUTIH CELANA', 'Gudang Ayres' FROM DUAL " +
        "WHERE NOT EXISTS (SELECT 1 FROM `barang` WHERE LOWER(`nama`) = 'brazil putih celana')",
    ],
  },
  {
    // Forecasting bahan KAIN: kuantitas dipisah jadi 2 — `pcs` (jumlah pesanan
    // customer, buat data Finance di rekap) + `kuantitas` (kg kebutuhan kain,
    // kolom lama tetap dipakai). Kolom `pcs` baru, default 0. (ADD COLUMN bisa
    // lempar Duplicate column saat re-run — benign, tetap ditandai applied.)
    name: '118_wo_forecast_bahan_pcs',
    up: [
      "ALTER TABLE `wo_forecast_bahan` ADD COLUMN `pcs` DECIMAL(12,2) NOT NULL DEFAULT 0 AFTER `kuantitas`",
    ],
  },
];

async function runMigrations(): Promise<void> {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS \`_migrations\` (
      \`id\` INT UNSIGNED NOT NULL AUTO_INCREMENT,
      \`filename\` VARCHAR(255) NOT NULL UNIQUE,
      \`applied_at\` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (\`id\`)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`
  );

  // Two-pass execution. Pass 1 runs every pending migration; some may
  // fail because a recovery migration (e.g. 026 recreating a dropped
  // table) sits later in the array. Pass 2 re-runs whatever failed on
  // pass 1 — by then the recovery migrations have applied, so ALTERs
  // that previously choked on "Table doesn't exist" succeed.
  const MAX_PASSES = 2;
  const collected: Record<string, MigrationReport> = {};

  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const [appliedRows] = await pool.execute('SELECT `filename` FROM `_migrations`');
    const applied = new Set<string>(
      (appliedRows as { filename: string }[]).map(r => r.filename)
    );

    for (const mig of MIGRATIONS) {
      if (applied.has(mig.name)) {
        // Keep the first report we generated (skipped-applied or applied).
        if (!collected[mig.name]) {
          collected[mig.name] = { name: mig.name, status: 'skipped-applied', errors: [] };
        }
        continue;
      }
      let allOk = true;
      const errors: string[] = [];
      for (const stmt of mig.up) {
        try {
          await pool.query(stmt);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const benign = /Duplicate column|already exists|Duplicate key|check that (column|it) exists|Can't DROP.*check that/i.test(msg);
          if (!benign) {
            console.error(`[migrate] pass ${pass} ${mig.name} stmt failed (continuing):`, msg);
            errors.push(`${stmt.slice(0, 80)}… → ${msg}`);
            allOk = false;
          }
        }
      }
      if (allOk) {
        await pool.execute('INSERT IGNORE INTO `_migrations` (`filename`) VALUES (?)', [mig.name]);
        console.log(`[migrate] pass ${pass} applied ${mig.name}`);
        collected[mig.name] = { name: mig.name, status: 'applied', errors: [] };
      } else {
        console.warn(`[migrate] pass ${pass} ${mig.name} had errors, not marking applied`);
        collected[mig.name] = { name: mig.name, status: 'failed', errors };
      }
    }

    // Early exit if nothing failed on this pass.
    const anyFailed = Object.values(collected).some(r => r.status === 'failed');
    if (!anyFailed) break;
  }

  lastReport = MIGRATIONS.map(m => collected[m.name] || { name: m.name, status: 'skipped-applied', errors: [] });
}
