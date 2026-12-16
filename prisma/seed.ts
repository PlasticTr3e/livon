import "dotenv/config";
import { createHash } from "node:crypto";
import pg from "pg";
import bcrypt from "bcryptjs";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

pg.defaults.parseInputDatesAsUTC = true;

const connectionString = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DIRECT_URL or DATABASE_URL must be set in .env");
}

const dbUrl = new URL(connectionString);
if (
  process.env.NODE_ENV === "production" ||
  (!["localhost", "127.0.0.1"].includes(dbUrl.hostname) &&
    process.env.ALLOW_REMOTE_SEED !== "true")
) {
  throw new Error(
    `Refusing to seed non-local database (${dbUrl.hostname}). Set ALLOW_REMOTE_SEED=true to override.`,
  );
}

function seedUuid(label: string): string {
  const bytes = createHash("sha256")
    .update(`livon-seed:${label}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

function daysAgo(days: number, hour = 10): Date {
  const d = new Date(Date.now() - days * DAY_MS);
  d.setHours(hour, 0, 0, 0);
  return d;
}

function hoursAgo(hours: number): Date {
  return new Date(Date.now() - hours * HOUR_MS);
}

function createSamplePdfBuffer(): Buffer {
  const content = [
    "%PDF-1.4",
    "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
    "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
    "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
    "4 0 obj << /Length 73 >> stream",
    "BT /F1 14 Tf 72 720 Td (RAB Proyek Livon Residence - Dokumen Resmi) Tj ET",
    "endstream endobj",
    "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
    "xref",
    "0 6",
    "0000000000 65535 f ",
    "0000000009 00000 n ",
    "0000000058 00000 n ",
    "0000000115 00000 n ",
    "0000000241 00000 n ",
    "0000000364 00000 n ",
    "trailer << /Size 6 /Root 1 0 R >>",
    "startxref",
    "434",
    "%%EOF",
    "",
  ].join("\n");
  return Buffer.from(content, "utf8");
}

// Minimal valid 1x1 green PNG
const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function uploadSeedMedia() {
  const bucket = process.env.S3_BUCKET || "livon-media";
  const endpoint = process.env.S3_ENDPOINT || "http://localhost:9000";
  const s3 = new S3Client({
    endpoint,
    region: process.env.S3_REGION || "us-east-1",
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.S3_ACCESS_KEY || "livon-app",
      secretAccessKey: process.env.S3_SECRET_KEY || "livon-app-secret",
    },
  });

  const pngBuffer = Buffer.from(SAMPLE_PNG_BASE64, "base64");
  const pdfBuffer = createSamplePdfBuffer();

  const objects = [
    {
      key: "seed/rab-proyek-livon.pdf",
      body: pdfBuffer,
      contentType: "application/pdf",
    },
    {
      key: "seed/bukti-transfer-ipl.png",
      body: pngBuffer,
      contentType: "image/png",
    },
    {
      key: "seed/nota-penyaluran-kas.png",
      body: pngBuffer,
      contentType: "image/png",
    },
  ];

  try {
    for (const obj of objects) {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: obj.key,
          Body: obj.body,
          ContentType: obj.contentType,
          CacheControl: "public, max-age=31536000, immutable",
        }),
      );
    }
    console.log(
      `Uploaded ${objects.length} sample media assets to MinIO (${bucket}).`,
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    console.warn(`Warning: Skipped MinIO seed upload (${msg}).`);
  }
}

async function main() {
  await uploadSeedMedia();

  const client = new pg.Client({ connectionString });
  await client.connect();

  const passwordHash = await bcrypt.hash("Livon123!", 10);
  const now = new Date();

  try {
    await client.query("BEGIN");

    await client.query(`
      TRUNCATE TABLE
        community_comment_likes,
        community_comments,
        community_post_likes,
        community_thread_items,
        community_posts,
        financial_transactions,
        payment_orders,
        resident_bills,
        finance_summaries,
        notifications,
        donations,
        votes,
        comments,
        project_updates,
        news,
        projects,
        project_categories,
        region_boundaries,
        verification_tokens,
        accounts,
        citizen_profiles,
        agency_profiles,
        users
      RESTART IDENTITY CASCADE;
    `);

    /* ==================== 1. USERS & PROFILES ==================== */
    const agencies = [
      {
        key: "dev-main",
        email: "developer@livon.id",
        role: "DEVELOPER",
        agencyName: "PT Livon Griya Mandiri",
        phone: "081122334401",
        address:
          "Kantor Pemasaran & Pengelola Livon Residence, Jl. Raya Jatinangor KM 21",
        isVerified: true,
        createdAt: daysAgo(180),
      },
      {
        key: "dev-tech",
        email: "teknik.developer@livon.id",
        role: "DEVELOPER",
        agencyName: "Divisi Teknik & Kawasan Livon",
        phone: "081122334409",
        address: "Kantor Operasional Lapangan Livon Residence",
        isVerified: true,
        createdAt: daysAgo(150),
      },
      {
        key: "agency-rw",
        email: "pengurus.rw@livon.id",
        role: "AGENCY",
        agencyName: "Pengurus RW 04 Livon Residence",
        phone: "081122334402",
        address: "Balai Warga RW 04 Livon Residence, Blok Utama No. 1",
        isVerified: true,
        createdAt: daysAgo(140),
      },
      {
        key: "agency-dkm",
        email: "dkm.masjid@livon.id",
        role: "AGENCY",
        agencyName: "DKM Masjid Al-Ikhlas & Sosial Warga",
        phone: "081122334403",
        address: "Masjid Al-Ikhlas Livon Residence, Zona Fasilitas Sosial",
        isVerified: true,
        createdAt: daysAgo(120),
      },
      {
        key: "agency-kt",
        email: "karangtaruna@livon.id",
        role: "AGENCY",
        agencyName: "Karang Taruna Tunas Mekar RW 04",
        phone: "081122334404",
        address: "Sekretariat Karang Taruna, Balai Warga Lt. 2",
        isVerified: false,
        createdAt: daysAgo(5),
      },
    ];

    const userIds: Record<string, string> = {};
    const agencyProfileIds: Record<string, string> = {};

    for (const item of agencies) {
      const userId = seedUuid(`user:${item.key}`);
      const profileId = seedUuid(`agencyProfile:${item.key}`);
      userIds[item.key] = userId;
      agencyProfileIds[item.key] = profileId;

      await client.query(
        `INSERT INTO users (id, email, "emailVerified", "passwordHash", role, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5::"Role", $6, $6)`,
        [
          userId,
          item.email,
          item.createdAt,
          passwordHash,
          item.role,
          item.createdAt,
        ],
      );

      await client.query(
        `INSERT INTO agency_profiles (id, "userId", "agencyName", phone, address, "isVerified")
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          profileId,
          userId,
          item.agencyName,
          item.phone,
          item.address,
          item.isVerified,
        ],
      );
    }

    const citizens = [
      {
        key: "warga-andi",
        email: "andi.pratama@livon.id",
        fullName: "Andi Pratama",
        phone: "081320001001",
        kkNumber: "3211150101200001",
        nik: "3211151205900001",
        blockHouse: "Melati",
        houseNumber: "10",
        isVerified: true,
        verifiedAt: daysAgo(110),
        verifiedBy: agencyProfileIds["agency-rw"],
        deletedAt: null as Date | null,
        createdAt: daysAgo(115),
      },
      {
        key: "warga-citra",
        email: "citra.lestari@livon.id",
        fullName: "Citra Lestari",
        phone: "081320001002",
        kkNumber: "3211150101200002",
        nik: "3211154807920002",
        blockHouse: "Anggrek",
        houseNumber: "21",
        isVerified: true,
        verifiedAt: daysAgo(105),
        verifiedBy: agencyProfileIds["agency-rw"],
        deletedAt: null,
        createdAt: daysAgo(110),
      },
      {
        key: "warga-budi",
        email: "budi.santoso@livon.id",
        fullName: "Budi Santoso",
        phone: "081320001003",
        kkNumber: "3211150101200003",
        nik: "3211151903880003",
        blockHouse: "Cendana",
        houseNumber: "08",
        isVerified: true,
        verifiedAt: daysAgo(100),
        verifiedBy: agencyProfileIds["agency-rw"],
        deletedAt: null,
        createdAt: daysAgo(105),
      },
      {
        key: "warga-rina",
        email: "rina.kusuma@livon.id",
        fullName: "Rina Kusuma Wardhani",
        phone: "081320001004",
        kkNumber: "3211150101200004",
        nik: "3211155511940004",
        blockHouse: "Melati",
        houseNumber: "04",
        isVerified: true,
        verifiedAt: daysAgo(90),
        verifiedBy: agencyProfileIds["agency-rw"],
        deletedAt: null,
        createdAt: daysAgo(95),
      },
      {
        key: "warga-hendra",
        email: "hendra.wijaya@livon.id",
        fullName: "Hendra Wijaya",
        phone: "081320001005",
        kkNumber: "3211150101200005",
        nik: "3211150709850005",
        blockHouse: "Bougenville",
        houseNumber: "15",
        isVerified: true,
        verifiedAt: daysAgo(85),
        verifiedBy: agencyProfileIds["agency-rw"],
        deletedAt: null,
        createdAt: daysAgo(90),
      },
      {
        key: "warga-dewi",
        email: "dewi.maharani@livon.id",
        fullName: "Dewi Maharani",
        phone: "081320001006",
        kkNumber: "3211150101200006",
        nik: "3211156102960006",
        blockHouse: "Kenanga",
        houseNumber: "05",
        isVerified: false,
        verifiedAt: null,
        verifiedBy: null,
        deletedAt: null,
        createdAt: daysAgo(2),
      },
      {
        key: "warga-farhan",
        email: "farhan.akbar@livon.id",
        fullName: "Farhan Akbar",
        phone: "081320001007",
        kkNumber: "3211150101200007",
        nik: "3211152304910007",
        blockHouse: "Cendana",
        houseNumber: "19",
        isVerified: false,
        verifiedAt: null,
        verifiedBy: null,
        deletedAt: daysAgo(3),
        createdAt: daysAgo(30),
      },
    ];

    for (const item of citizens) {
      const userId = seedUuid(`user:${item.key}`);
      const profileId = seedUuid(`citizenProfile:${item.key}`);
      userIds[item.key] = userId;

      await client.query(
        `INSERT INTO users (id, email, "emailVerified", "passwordHash", role, "createdAt", "updatedAt", "deletedAt")
         VALUES ($1, $2, $3, $4, 'WARGA'::"Role", $5, $5, $6)`,
        [
          userId,
          item.email,
          item.createdAt,
          passwordHash,
          item.createdAt,
          item.deletedAt,
        ],
      );

      await client.query(
        `INSERT INTO citizen_profiles (id, "userId", "fullName", phone, "kkNumber", nik, "blockHouse", "houseNumber", "isVerified", "verifiedAt", "verifiedBy")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          profileId,
          userId,
          item.fullName,
          item.phone,
          item.kkNumber,
          item.nik,
          item.blockHouse,
          item.houseNumber,
          item.isVerified,
          item.verifiedAt,
          item.verifiedBy,
        ],
      );
    }

    /* ==================== 2. ACCOUNTS & VERIFICATION TOKENS ==================== */
    const oauthUsers = [
      { key: "warga-andi", googleSub: "108294719283746500001" },
      { key: "warga-citra", googleSub: "108294719283746500002" },
      { key: "warga-hendra", googleSub: "108294719283746500005" },
    ];
    for (const acc of oauthUsers) {
      await client.query(
        `INSERT INTO accounts (id, "userId", type, provider, "providerAccountId", scope, token_type, expires_at)
         VALUES ($1, $2, 'oauth', 'google', $3, 'openid email profile', 'Bearer', $4)`,
        [
          seedUuid(`account:${acc.key}`),
          userIds[acc.key],
          acc.googleSub,
          Math.floor(Date.now() / 1000) + 3600,
        ],
      );
    }

    const tokenSamples = [
      {
        identifier: "dewi.maharani@livon.id",
        token: "verify-seed-dewi-maharani-001",
      },
      {
        identifier: "karangtaruna@livon.id",
        token: "verify-seed-karangtaruna-002",
      },
      {
        identifier: "budi.santoso@livon.id",
        token: "reset-seed-budi-santoso-003",
      },
    ];
    for (const t of tokenSamples) {
      await client.query(
        `INSERT INTO verification_tokens (identifier, token, expires)
         VALUES ($1, $2, $3)`,
        [t.identifier, t.token, new Date(Date.now() + DAY_MS)],
      );
    }

    /* ==================== 3. REGION BOUNDARIES (PostGIS) ==================== */
    const boundaries = [
      {
        key: "livon-estate",
        name: "Kawasan Perumahan Livon Residence",
        wkt: "POLYGON((107.7729 -6.9436, 107.7781 -6.9436, 107.7781 -6.9389, 107.7729 -6.9389, 107.7729 -6.9436))",
      },
      {
        key: "cluster-melati-anggrek",
        name: "Cluster Melati & Anggrek",
        wkt: "POLYGON((107.7731 -6.9412, 107.7755 -6.9412, 107.7755 -6.9391, 107.7731 -6.9391, 107.7731 -6.9412))",
      },
      {
        key: "cluster-cendana-bougenville",
        name: "Cluster Cendana & Bougenville",
        wkt: "POLYGON((107.7756 -6.9434, 107.7779 -6.9434, 107.7779 -6.9413, 107.7756 -6.9413, 107.7756 -6.9434))",
      },
      {
        key: "zona-fasum",
        name: "Zona Balai Warga & Taman Terpadu",
        wkt: "POLYGON((107.7743 -6.9422, 107.7766 -6.9422, 107.7766 -6.9408, 107.7743 -6.9408, 107.7743 -6.9422))",
      },
    ];
    for (const b of boundaries) {
      await client.query(
        `INSERT INTO region_boundaries (id, name, geom)
         VALUES ($1, $2, ST_GeomFromText($3, 4326))`,
        [seedUuid(`boundary:${b.key}`), b.name, b.wkt],
      );
    }

    /* ==================== 4. PROJECT CATEGORIES & PROJECTS ==================== */
    const categoryNames = [
      "Infrastruktur & Jalan",
      "Drainase & Lingkungan",
      "Keamanan & Penerangan",
      "Fasilitas Sosial & Taman",
      "Transportasi & Keselamatan",
    ];
    const categoryIds: Record<string, number> = {};
    for (const name of categoryNames) {
      const res = await client.query<{ id: number }>(
        `INSERT INTO project_categories (name) VALUES ($1) RETURNING id`,
        [name],
      );
      categoryIds[name] = res.rows[0].id;
    }

    const projectsData = [
      {
        key: "boulevard",
        title: "Pengaspalan Ulang & Perbaikan Drainase Jalan Boulevard Utama",
        description:
          "Pengaspalan ulang hotmix sepanjang 450 meter di Jalan Boulevard Utama Livon Residence beserta perbaikan grill drainase sisi kiri-kanan agar bebas genangan saat hujan deras.",
        status: "BERJALAN",
        budgetTarget: 120_000_000,
        priorityScore: 91.4,
        estimatedDurationDays: 45,
        startDate: daysAgo(18),
        latitude: -6.941,
        longitude: 107.7755,
        address:
          "Jl. Boulevard Utama Livon Residence, Gerbang Utama - Bundaran Taman",
        categoryName: "Infrastruktur & Jalan",
        agencyKey: "dev-main",
        imageUrls: [
          "https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=1200&q=80",
          "https://images.unsplash.com/photo-1504307651254-35680f356dfd?auto=format&fit=crop&w=1200&q=80",
        ],
        createdAt: daysAgo(40),
      },
      {
        key: "cctv-melati",
        title:
          "Pemasangan CCTV Smart Gate & Penerangan Tenaga Surya Cluster Melati",
        description:
          "Penambahan 8 titik kamera CCTV resolusi 4K di gerbang masuk serta 12 tiang PJU tenaga surya di koridor Cluster Melati dan Anggrek untuk meningkatkan keamanan malam hari.",
        status: "BERJALAN",
        budgetTarget: 65_000_000,
        priorityScore: 88.2,
        estimatedDurationDays: 30,
        startDate: daysAgo(10),
        latitude: -6.9401,
        longitude: 107.7742,
        address: "Pos Keamanan & Koridor Utama Cluster Melati, Livon Residence",
        categoryName: "Keamanan & Penerangan",
        agencyKey: "agency-rw",
        imageUrls: [
          "https://images.unsplash.com/photo-1557597774-9d273605dfa9?auto=format&fit=crop&w=1200&q=80",
          "https://images.unsplash.com/photo-1509391366360-2e959784a276?auto=format&fit=crop&w=1200&q=80",
        ],
        createdAt: daysAgo(32),
      },
      {
        key: "taman-jogging",
        title: "Pembangunan Taman Bermain Anak & Jogging Track RW 04",
        description:
          "Revitalisasi lahan fasos seluas 600 m² menjadi ruang terbuka hijau ramah keluarga dengan lintasan jogging rubber-paving, area bermain anak, dan gazebo warga.",
        status: "DISETUJUI",
        budgetTarget: 85_000_000,
        priorityScore: 84.7,
        estimatedDurationDays: 60,
        startDate: daysAgo(-7),
        latitude: -6.9416,
        longitude: 107.7763,
        address: "Area Fasilitas Umum Tengah, Samping Balai Warga RW 04",
        categoryName: "Fasilitas Sosial & Taman",
        agencyKey: "dev-main",
        imageUrls: [
          "https://images.unsplash.com/photo-1588714477688-cf28a50e94f7?auto=format&fit=crop&w=1200&q=80",
        ],
        createdAt: daysAgo(25),
      },
      {
        key: "biopori-cendana",
        title: "Sumur Resapan Biopori & Normalisasi Gorong-Gorong Blok Cendana",
        description:
          "Pembuatan 40 titik lubang resapan biopori dan pengerukan sedimen gorong-gorong di Blok Cendana serta Bougenville untuk mengantisipasi limpasan air musim hujan.",
        status: "USULAN",
        budgetTarget: 45_000_000,
        priorityScore: 78.5,
        estimatedDurationDays: 21,
        startDate: null,
        latitude: -6.9426,
        longitude: 107.7771,
        address: "Jl. Cendana Raya & Blok Bougenville, Livon Residence",
        categoryName: "Drainase & Lingkungan",
        agencyKey: "agency-rw",
        imageUrls: [
          "https://images.unsplash.com/photo-1541888946425-d81bb19240f5?auto=format&fit=crop&w=1200&q=80",
        ],
        createdAt: daysAgo(15),
      },
      {
        key: "rambu-sekolah",
        title:
          "Penataan Marka Penyeberangan, Speed Bump & Rambu Zona Aman Anak",
        description:
          "Pengecatan zebra cross thermoplastik, pemasangan 6 titik polisi tidur karet standar, dan cermin cembung di setiap persimpangan cluster perumahan.",
        status: "USULAN",
        budgetTarget: 28_000_000,
        priorityScore: 74.1,
        estimatedDurationDays: 14,
        startDate: null,
        latitude: -6.9396,
        longitude: 107.7768,
        address: "Simpang Tiga Cluster Anggrek & Area PAUD Livon",
        categoryName: "Transportasi & Keselamatan",
        agencyKey: "dev-tech",
        imageUrls: [
          "https://images.unsplash.com/photo-1517649763962-0c623066013b?auto=format&fit=crop&w=1200&q=80",
        ],
        createdAt: daysAgo(10),
      },
      {
        key: "balai-warga",
        title: "Renovasi Balai Warga & Posyandu Terpadu Livon Residence",
        description:
          "Perbaikan atap baja ringan, pengecatan interior-eksterior, pemasangan AC ruang pertemuan, serta pengadaan meja layanan Posyandu dan arsip RW.",
        status: "SELESAI",
        budgetTarget: 50_000_000,
        priorityScore: 95.0,
        estimatedDurationDays: 35,
        startDate: daysAgo(90),
        latitude: -6.9419,
        longitude: 107.7745,
        address: "Balai Warga RW 04 Blok Utama No. 1, Livon Residence",
        categoryName: "Fasilitas Sosial & Taman",
        agencyKey: "dev-main",
        imageUrls: [
          "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1200&q=80",
        ],
        createdAt: daysAgo(110),
      },
    ];

    const projectIds: Record<string, string> = {};
    for (const p of projectsData) {
      const id = seedUuid(`project:${p.key}`);
      projectIds[p.key] = id;
      await client.query(
        `INSERT INTO projects (
          id, title, description, status, "budgetTarget", "currentFunding", "priorityScore",
          "imageUrls", latitude, longitude, address, "locationGeom", "estimatedDurationDays",
          "startDate", "categoryId", "agencyId", "createdAt", "updatedAt", "documentUrl"
        ) VALUES (
          $1, $2, $3, $4::"ProjectStatus", $5, 0, $6,
          $7, $8, $9, $10, ST_SetSRID(ST_MakePoint($9, $8), 4326), $11,
          $12, $13, $14, $15, $15, $16
        )`,
        [
          id,
          p.title,
          p.description,
          p.status,
          p.budgetTarget,
          p.priorityScore,
          p.imageUrls,
          p.latitude,
          p.longitude,
          p.address,
          p.estimatedDurationDays,
          p.startDate,
          categoryIds[p.categoryName],
          userIds[p.agencyKey],
          p.createdAt,
          ["/media/seed/rab-proyek-livon.pdf"],
        ],
      );
    }

    /* ==================== 5. PROJECT UPDATES ==================== */
    const updates = [
      {
        projectKey: "boulevard",
        title: "Pengerukan Saluran & Pemasangan Grill Besi Tahap 1",
        description:
          "Seluruh sedimen sepanjang 200 meter di sisi barat Jalan Boulevard telah dibersihkan dan 14 unit grill drainase heavy-duty sudah terpasang.",
        imageUrls: [
          "https://images.unsplash.com/photo-1504307651254-35680f356dfd?auto=format&fit=crop&w=1000&q=80",
        ],
        createdAt: daysAgo(12),
      },
      {
        projectKey: "boulevard",
        title: "Penghamparan Lapisan Aspal Hotmix Segmen Gerbang Utama",
        description:
          "Pengaspalan segmen pertama dari gerbang utama hingga bundaran taman selesai 65%. Pengalihan arus sementara diterapkan pukul 08.00–16.00 WIB.",
        imageUrls: [
          "https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=1000&q=80",
        ],
        createdAt: daysAgo(4),
      },
      {
        projectKey: "cctv-melati",
        title: "Penarikan Kabel Fiber & Instalasi Tiang PJU Surya",
        description:
          "8 dari 12 titik tiang PJU tenaga surya di Cluster Melati sudah berdiri dan diuji nyala otomatis pada pukul 18.00 WIB.",
        imageUrls: [
          "https://images.unsplash.com/photo-1509391366360-2e959784a276?auto=format&fit=crop&w=1000&q=80",
        ],
        createdAt: daysAgo(6),
      },
      {
        projectKey: "cctv-melati",
        title: "Kalibrasi Kamera Smart Gate & Integrasi Ruang Jaga",
        description:
          "4 kamera ANPR di gerbang utama telah terhubung ke monitor pos satpam 24 jam dengan retensi rekaman 30 hari.",
        imageUrls: [
          "https://images.unsplash.com/photo-1557597774-9d273605dfa9?auto=format&fit=crop&w=1000&q=80",
        ],
        createdAt: daysAgo(1),
      },
      {
        projectKey: "taman-jogging",
        title: "Finalisasi Desain Tapak & Persetujuan RAB Warga",
        description:
          "Desain akhir area bermain anak dan jalur jogging disetujui dalam rapat koordinasi RW 04 dan tim teknik pengembang.",
        imageUrls: [],
        createdAt: daysAgo(8),
      },
      {
        projectKey: "taman-jogging",
        title: "Pengukuran Lahan & Pembersihan Area Fasos",
        description:
          "Pematokan batas lintasan jogging dan pembersihan semak di area fasos tengah telah selesai dilakukan.",
        imageUrls: [],
        createdAt: daysAgo(2),
      },
      {
        projectKey: "balai-warga",
        title: "Pemasangan Atap Baja Ringan & Plafon PVC Selesai",
        description:
          "Struktur atap baru bebas bocor dan pemasangan plafon serta lampu LED hemat energi rampung sesuai jadwal.",
        imageUrls: [],
        createdAt: daysAgo(65),
      },
      {
        projectKey: "balai-warga",
        title: "Serah Terima Kunci & Operasional Perdana Posyandu",
        description:
          "Balai Warga & Posyandu Terpadu resmi beroperasi dan langsung digunakan untuk kegiatan Posyandu Balita bulanan.",
        imageUrls: [
          "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1000&q=80",
        ],
        createdAt: daysAgo(45),
      },
    ];
    for (const [idx, u] of updates.entries()) {
      await client.query(
        `INSERT INTO project_updates (id, "projectId", title, description, "imageUrls", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        [
          seedUuid(`projectUpdate:${idx + 1}`),
          projectIds[u.projectKey],
          u.title,
          u.description,
          u.imageUrls,
          u.createdAt,
        ],
      );
    }

    /* ==================== 6. VOTES ==================== */
    const voteMatrix: Array<{
      projectKey: string;
      userKey: string;
      type: "UPVOTE" | "DOWNVOTE";
    }> = [
      { projectKey: "boulevard", userKey: "warga-andi", type: "UPVOTE" },
      { projectKey: "boulevard", userKey: "warga-citra", type: "UPVOTE" },
      { projectKey: "boulevard", userKey: "warga-budi", type: "UPVOTE" },
      { projectKey: "boulevard", userKey: "warga-rina", type: "UPVOTE" },
      { projectKey: "boulevard", userKey: "warga-hendra", type: "UPVOTE" },
      { projectKey: "cctv-melati", userKey: "warga-andi", type: "UPVOTE" },
      { projectKey: "cctv-melati", userKey: "warga-citra", type: "UPVOTE" },
      { projectKey: "cctv-melati", userKey: "warga-rina", type: "UPVOTE" },
      { projectKey: "cctv-melati", userKey: "warga-hendra", type: "UPVOTE" },
      { projectKey: "taman-jogging", userKey: "warga-andi", type: "UPVOTE" },
      { projectKey: "taman-jogging", userKey: "warga-citra", type: "UPVOTE" },
      { projectKey: "taman-jogging", userKey: "warga-rina", type: "UPVOTE" },
      { projectKey: "taman-jogging", userKey: "warga-budi", type: "DOWNVOTE" },
      { projectKey: "biopori-cendana", userKey: "warga-budi", type: "UPVOTE" },
      {
        projectKey: "biopori-cendana",
        userKey: "warga-hendra",
        type: "UPVOTE",
      },
      { projectKey: "biopori-cendana", userKey: "warga-andi", type: "UPVOTE" },
      { projectKey: "biopori-cendana", userKey: "warga-citra", type: "UPVOTE" },
      { projectKey: "rambu-sekolah", userKey: "warga-citra", type: "UPVOTE" },
      { projectKey: "rambu-sekolah", userKey: "warga-rina", type: "UPVOTE" },
      {
        projectKey: "rambu-sekolah",
        userKey: "warga-hendra",
        type: "DOWNVOTE",
      },
      { projectKey: "balai-warga", userKey: "warga-andi", type: "UPVOTE" },
      { projectKey: "balai-warga", userKey: "warga-citra", type: "UPVOTE" },
      { projectKey: "balai-warga", userKey: "warga-budi", type: "UPVOTE" },
      { projectKey: "balai-warga", userKey: "warga-hendra", type: "UPVOTE" },
    ];
    for (const v of voteMatrix) {
      await client.query(
        `INSERT INTO votes (id, "projectId", "userId", type, "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4::"VoteType", $5, $5)`,
        [
          seedUuid(`vote:${v.projectKey}:${v.userKey}`),
          projectIds[v.projectKey],
          userIds[v.userKey],
          v.type,
          daysAgo(7),
        ],
      );
    }

    /* ==================== 7. PROJECT DONATIONS ==================== */
    const projectDonations: Array<{
      key: string;
      projectKey: string;
      userKey: string;
      amount: number;
      status: "SUCCESS" | "PENDING" | "FAILED";
      method: string;
      days: number;
    }> = [
      {
        key: "d1",
        projectKey: "boulevard",
        userKey: "warga-andi",
        amount: 25_000_000,
        status: "SUCCESS",
        method: "bca_va",
        days: 20,
      },
      {
        key: "d2",
        projectKey: "boulevard",
        userKey: "warga-hendra",
        amount: 30_000_000,
        status: "SUCCESS",
        method: "mandiri_va",
        days: 17,
      },
      {
        key: "d3",
        projectKey: "boulevard",
        userKey: "warga-citra",
        amount: 20_000_000,
        status: "SUCCESS",
        method: "qris",
        days: 12,
      },
      {
        key: "d4",
        projectKey: "boulevard",
        userKey: "warga-rina",
        amount: 15_000_000,
        status: "SUCCESS",
        method: "gopay",
        days: 6,
      },
      {
        key: "d5",
        projectKey: "boulevard",
        userKey: "warga-budi",
        amount: 5_000_000,
        status: "PENDING",
        method: "bni_va",
        days: 1,
      },
      {
        key: "d6",
        projectKey: "cctv-melati",
        userKey: "warga-andi",
        amount: 18_000_000,
        status: "SUCCESS",
        method: "bca_va",
        days: 14,
      },
      {
        key: "d7",
        projectKey: "cctv-melati",
        userKey: "warga-rina",
        amount: 12_000_000,
        status: "SUCCESS",
        method: "qris",
        days: 9,
      },
      {
        key: "d8",
        projectKey: "cctv-melati",
        userKey: "warga-citra",
        amount: 15_000_000,
        status: "SUCCESS",
        method: "gopay",
        days: 4,
      },
      {
        key: "d9",
        projectKey: "taman-jogging",
        userKey: "warga-hendra",
        amount: 22_000_000,
        status: "SUCCESS",
        method: "mandiri_va",
        days: 11,
      },
      {
        key: "d10",
        projectKey: "taman-jogging",
        userKey: "warga-citra",
        amount: 13_000_000,
        status: "SUCCESS",
        method: "qris",
        days: 5,
      },
      {
        key: "d11",
        projectKey: "biopori-cendana",
        userKey: "warga-budi",
        amount: 8_500_000,
        status: "SUCCESS",
        method: "bri_va",
        days: 7,
      },
      {
        key: "d12",
        projectKey: "biopori-cendana",
        userKey: "warga-hendra",
        amount: 3_000_000,
        status: "PENDING",
        method: "qris",
        days: 1,
      },
      {
        key: "d13",
        projectKey: "rambu-sekolah",
        userKey: "warga-rina",
        amount: 4_500_000,
        status: "SUCCESS",
        method: "gopay",
        days: 3,
      },
      {
        key: "d14",
        projectKey: "rambu-sekolah",
        userKey: "warga-budi",
        amount: 2_000_000,
        status: "FAILED",
        method: "bca_va",
        days: 2,
      },
      {
        key: "d15",
        projectKey: "balai-warga",
        userKey: "warga-andi",
        amount: 25_000_000,
        status: "SUCCESS",
        method: "bca_va",
        days: 75,
      },
      {
        key: "d16",
        projectKey: "balai-warga",
        userKey: "warga-hendra",
        amount: 25_000_000,
        status: "SUCCESS",
        method: "mandiri_va",
        days: 68,
      },
    ];

    const fundingTotals: Record<string, number> = {};
    for (const d of projectDonations) {
      const paidAt = d.status === "SUCCESS" ? daysAgo(d.days, 14) : null;
      const createdAt = daysAgo(d.days, 13);
      if (d.status === "SUCCESS") {
        fundingTotals[d.projectKey] =
          (fundingTotals[d.projectKey] ?? 0) + d.amount;
      }
      await client.query(
        `INSERT INTO donations (
          id, "orderId", "gatewayTransactionId", "projectId", "userId", amount,
          status, "paymentMethod", "paymentUrl", "paidAt", "createdAt", "updatedAt"
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::"DonationStatus", $8, $9, $10, $11, $11)`,
        [
          seedUuid(`donation:${d.key}`),
          `LIVON-PROJ-${d.key.toUpperCase()}`,
          d.status === "SUCCESS" ? `MID-PROJ-${d.key.toUpperCase()}` : null,
          projectIds[d.projectKey],
          userIds[d.userKey],
          d.amount,
          d.status,
          d.method,
          `https://app.sandbox.midtrans.com/snap/v2/vtweb/seed-${d.key}`,
          paidAt,
          createdAt,
        ],
      );
    }

    for (const [projectKey, total] of Object.entries(fundingTotals)) {
      await client.query(
        `UPDATE projects SET "currentFunding" = $1 WHERE id = $2`,
        [total, projectIds[projectKey]],
      );
    }

    /* ==================== 8. NEWS ==================== */
    const newsItems = [
      {
        key: "news-pengaspalan",
        authorKey: "dev-main",
        title: "Rekayasa Lalu Lintas Selama Pengaspalan Jalan Boulevard Utama",
        content:
          "Kepada seluruh penghuni Livon Residence, pengerjaan pengaspalan ulang Jalan Boulevard Utama berlangsung mulai pekan ini hingga dua pekan ke depan. Selama pukul 08.00–16.00 WIB, akses kendaraan roda empat diarahkan melalui jalur alternatif Cluster Melati. Mohon mengurangi kecepatan dan mengikuti arahan petugas keamanan di lapangan.",
        thumbnailUrl:
          "https://images.unsplash.com/photo-1515162816999-a0c47dc192f7?auto=format&fit=crop&w=1200&q=80",
        publishedAt: daysAgo(11),
      },
      {
        key: "news-kerjabakti",
        authorKey: "agency-rw",
        title: "Jadwal Kerja Bakti Lingkungan & Fogging Serentak RW 04",
        content:
          "Pengurus RW 04 mengundang seluruh warga untuk berpartisipasi dalam kerja bakti pembersihan saluran drainase dan taman bermain pada hari Minggu pukul 07.00 WIB. Setelah kerja bakti, tim puskesmas kecamatan akan melaksanakan fogging pencegahan DBD di seluruh blok perumahan.",
        thumbnailUrl:
          "https://images.unsplash.com/photo-1559027615-cd4628902d4a?auto=format&fit=crop&w=1200&q=80",
        publishedAt: daysAgo(7),
      },
      {
        key: "news-ipl-digital",
        authorKey: "dev-main",
        title:
          "Pembayaran IPL Bulanan Kini Mendukung QRIS & Virtual Account Otomatis",
        content:
          "Warga kini dapat membayar tagihan Iuran Pengelolaan Lingkungan (IPL) langsung melalui menu Billing & Care menggunakan QRIS, GoPay, maupun Virtual Account bank. Status tagihan otomatis tercatat lunas dan kwitansi digital dapat diunduh kapan saja.",
        thumbnailUrl:
          "https://images.unsplash.com/photo-1556742049-0cfed4f6a45d?auto=format&fit=crop&w=1200&q=80",
        publishedAt: daysAgo(5),
      },
      {
        key: "news-posyandu",
        authorKey: "agency-rw",
        title:
          "Posyandu Balita & Pemeriksaan Kesehatan Lansia di Balai Warga Baru",
        content:
          "Balai Warga RW 04 yang baru selesai direnovasi mulai melayani Posyandu Balita dan cek tekanan darah gratis bagi lansia setiap Sabtu minggu kedua pukul 08.30–11.30 WIB.",
        thumbnailUrl:
          "https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=1200&q=80",
        publishedAt: daysAgo(3),
      },
      {
        key: "news-sosial",
        authorKey: "agency-dkm",
        title: "Laporan Penyaluran Kantong Kepedulian Warga Bulan Ini",
        content:
          "Terima kasih kepada para donatur Livon Residence. Dana dari Kantong Kepedulian Warga telah disalurkan untuk 20 paket sembako lansia, santunan biaya rawat inap warga Blok Cendana, serta cadangan logistik sosial RW.",
        thumbnailUrl:
          "https://images.unsplash.com/photo-1593113598332-cd288d649433?auto=format&fit=crop&w=1200&q=80",
        publishedAt: daysAgo(1),
      },
    ];

    const newsIds: Record<string, string> = {};
    for (const n of newsItems) {
      const id = seedUuid(`news:${n.key}`);
      newsIds[n.key] = id;
      await client.query(
        `INSERT INTO news (id, "createdById", title, content, "thumbnailUrl", "publishedAt", "createdAt", "updatedAt")
         VALUES ($1, $2, $3, $4, $5, $6, $6, $6)`,
        [
          id,
          userIds[n.authorKey],
          n.title,
          n.content,
          n.thumbnailUrl,
          n.publishedAt,
        ],
      );
    }

    /* ==================== 9. COMMENTS (Projects & News, with Sentiment & Replies) ==================== */
    const commentsData: Array<{
      key: string;
      projectKey?: string;
      newsKey?: string;
      userKey: string;
      parentKey?: string;
      text: string;
      sentiment: "POSITIF" | "NETRAL" | "NEGATIF";
      score: number;
      days: number;
    }> = [
      {
        key: "c1",
        projectKey: "boulevard",
        userKey: "warga-andi",
        text: "Progres pengaspalan tahap 1 sangat rapi dan air hujan kemarin langsung surut berkat grill drainase baru.",
        sentiment: "POSITIF",
        score: 0.93,
        days: 5,
      },
      {
        key: "c2",
        projectKey: "boulevard",
        userKey: "dev-main",
        parentKey: "c1",
        text: "Terima kasih Pak Andi. Segmen kedua menuju bundaran akan dirampungkan akhir pekan ini.",
        sentiment: "POSITIF",
        score: 0.89,
        days: 4,
      },
      {
        key: "c3",
        projectKey: "boulevard",
        userKey: "warga-budi",
        text: "Mohon rambu pengalihan arus di depan Blok Cendana ditambah supaya mobil pengantar paket tidak bingung.",
        sentiment: "NEGATIF",
        score: 0.78,
        days: 3,
      },
      {
        key: "c4",
        projectKey: "cctv-melati",
        userKey: "warga-citra",
        text: "Lampu tenaga surya di koridor Melati sangat terang, sekarang jalan kaki malam hari terasa jauh lebih aman.",
        sentiment: "POSITIF",
        score: 0.95,
        days: 4,
      },
      {
        key: "c5",
        projectKey: "cctv-melati",
        userKey: "warga-rina",
        text: "Apakah rekaman CCTV gerbang bisa diakses pengurus RW jika terjadi kehilangan paket?",
        sentiment: "NETRAL",
        score: 0.82,
        days: 2,
      },
      {
        key: "c6",
        projectKey: "cctv-melati",
        userKey: "agency-rw",
        parentKey: "c5",
        text: "Bisa Bu Rina, warga cukup melapor ke pos jaga atau pengurus RW untuk peninjauan rekaman bersama.",
        sentiment: "POSITIF",
        score: 0.87,
        days: 1,
      },
      {
        key: "c7",
        projectKey: "taman-jogging",
        userKey: "warga-rina",
        text: "Sangat menantikan area bermain anak yang aman dengan lantai karet empuk.",
        sentiment: "POSITIF",
        score: 0.91,
        days: 6,
      },
      {
        key: "c8",
        projectKey: "biopori-cendana",
        userKey: "warga-hendra",
        text: "Titik biopori di ujung Jalan Bougenville perlu diprioritaskan karena genangan masih muncul saat hujan lebat.",
        sentiment: "NETRAL",
        score: 0.81,
        days: 4,
      },
      {
        key: "c9",
        projectKey: "rambu-sekolah",
        userKey: "warga-citra",
        text: "Setuju sekali dengan speed bump tambahan, beberapa kurir sering melaju terlalu kencang di simpang Anggrek.",
        sentiment: "NEGATIF",
        score: 0.76,
        days: 3,
      },
      {
        key: "c10",
        projectKey: "balai-warga",
        userKey: "warga-andi",
        text: "Balai warga sekarang nyaman dan sejuk untuk rapat RT maupun kegiatan Posyandu.",
        sentiment: "POSITIF",
        score: 0.94,
        days: 20,
      },
      {
        key: "c11",
        newsKey: "news-pengaspalan",
        userKey: "warga-hendra",
        text: "Info rekayasa lalu lintas ini sangat membantu, kami sudah mengarahkan tamu lewat jalur Melati.",
        sentiment: "POSITIF",
        score: 0.88,
        days: 10,
      },
      {
        key: "c12",
        newsKey: "news-kerjabakti",
        userKey: "warga-andi",
        text: "Siap hadir Minggu pagi bersama keluarga, kami bawa sapu lidi dan sarung tangan tambahan.",
        sentiment: "POSITIF",
        score: 0.92,
        days: 6,
      },
      {
        key: "c13",
        newsKey: "news-kerjabakti",
        userKey: "warga-budi",
        text: "Apakah fogging juga menjangkau halaman belakang rumah dekat selokan?",
        sentiment: "NETRAL",
        score: 0.84,
        days: 5,
      },
      {
        key: "c14",
        newsKey: "news-ipl-digital",
        userKey: "warga-citra",
        text: "Pembayaran lewat QRIS langsung terverifikasi dalam hitungan detik, praktis sekali!",
        sentiment: "POSITIF",
        score: 0.95,
        days: 4,
      },
      {
        key: "c15",
        newsKey: "news-posyandu",
        userKey: "warga-rina",
        text: "Jadwal Sabtu pagi sangat pas untuk orang tua yang bekerja di hari biasa.",
        sentiment: "POSITIF",
        score: 0.9,
        days: 2,
      },
      {
        key: "c16",
        newsKey: "news-sosial",
        userKey: "warga-hendra",
        text: "Transparansi penyaluran dana sosial seperti ini bikin warga makin percaya untuk berdonasi.",
        sentiment: "POSITIF",
        score: 0.94,
        days: 1,
      },
    ];

    for (const c of commentsData) {
      await client.query(
        `INSERT INTO comments (
          id, "projectId", "newsId", "userId", parent_comment_id, text,
          "sentimentLabel", "sentimentScore", "createdAt", "updatedAt"
        ) VALUES ($1, $2, $3, $4, $5, $6, $7::"SentimentLabel", $8, $9, $9)`,
        [
          seedUuid(`comment:${c.key}`),
          c.projectKey ? projectIds[c.projectKey] : null,
          c.newsKey ? newsIds[c.newsKey] : null,
          userIds[c.userKey],
          c.parentKey ? seedUuid(`comment:${c.parentKey}`) : null,
          c.text,
          c.sentiment,
          c.score,
          daysAgo(c.days, 15),
        ],
      );
    }

    /* ==================== 10. COMMUNITY POSTS, THREADS, LIKES & COMMENTS ==================== */
    const postsData = [
      {
        key: "post-kerjabakti",
        userKey: "agency-rw",
        content:
          "Selamat pagi warga Livon Residence! Mengingatkan agenda Kerja Bakti & Bersih Drainase hari Minggu ini pukul 07.00 WIB. Titik kumpul di Balai Warga RW 04. Tersedia bubur ayam dan teh hangat untuk seluruh peserta.",
        images: [
          "https://images.unsplash.com/photo-1559027615-cd4628902d4a?auto=format&fit=crop&w=1000&q=80",
        ],
        createdAt: hoursAgo(42),
        threads: [
          {
            order: 1,
            text: "Pembagian zona: Cluster Melati-Anggrek fokus pemangkasan dahan & sapu jalan; Cluster Cendana-Bougenville fokus pembersihan bak kontrol drainase.",
            imageUrl: null,
          },
          {
            order: 2,
            text: "Peralatan tambahan seperti cangkul, gerobak sampah, dan plastik pilah sudah disiapkan di depan Balai Warga.",
            imageUrl: null,
          },
        ],
      },
      {
        key: "post-lampu-taman",
        userKey: "warga-andi",
        content:
          "Izin melapor ke pengelola dan pengurus RW, dua lampu taman di sisi utara bundaran Blok Melati tadi malam sempat berkedip lalu padam sekitar pukul 22.00 WIB. Mohon dibantu pengecekan ya.",
        images: [],
        createdAt: hoursAgo(28),
        threads: [
          {
            order: 1,
            text: "Update pagi ini: petugas keamanan sudah memasang kerucut penanda sementara di dekat tiang tersebut.",
            imageUrl: null,
          },
        ],
      },
      {
        key: "post-lari-pagi",
        userKey: "warga-citra",
        content:
          "Ada warga yang mau ikut lari santai 3 km keliling perumahan tiap Sabtu pagi jam 06.00? Start dari Taman Terpadu, pace santai ramah pemula!",
        images: [
          "https://images.unsplash.com/photo-1571019613454-1cb2f99b2d8b?auto=format&fit=crop&w=1000&q=80",
        ],
        createdAt: hoursAgo(18),
        threads: [],
      },
      {
        key: "post-pengaspalan-info",
        userKey: "dev-main",
        content:
          "Update lapangan proyek Jalan Boulevard Utama: pengerjaan lapis pondasi atas telah rampung dan besok pagi memasuki tahap penghamparan aspal hotmix. Terima kasih atas kesabaran seluruh penghuni Livon Residence.",
        images: [
          "https://images.unsplash.com/photo-1504307651254-35680f356dfd?auto=format&fit=crop&w=1000&q=80",
        ],
        createdAt: hoursAgo(12),
        threads: [
          {
            order: 1,
            text: "Bagi warga yang memarkir kendaraan di bahu jalan Boulevard, mohon dipindahkan ke carport atau area parkir Balai Warga mulai pukul 07.30 WIB.",
            imageUrl: null,
          },
        ],
      },
      {
        key: "post-donasi-sosial",
        userKey: "agency-dkm",
        content:
          "Alhamdulillah dana Kantong Kepedulian Warga untuk bantuan rawat inap Bapak Suyanto (Blok Cendana) telah kami serahkan langsung kepada keluarga. Terima kasih atas kepedulian seluruh tetangga.",
        images: [
          "https://images.unsplash.com/photo-1593113598332-cd288d649433?auto=format&fit=crop&w=1000&q=80",
        ],
        createdAt: hoursAgo(6),
        threads: [],
      },
      {
        key: "post-kuliner-warga",
        userKey: "warga-rina",
        content:
          "Halo tetangga! Minggu depan bazar UMKM warga dibuka lagi di pelataran Balai Warga setelah senam pagi. Yang mau titip lapak jajanan rumahan boleh hubungi saya atau Bu Citra ya.",
        images: [],
        createdAt: hoursAgo(2),
        threads: [
          {
            order: 1,
            text: "Sudah ada 7 tenant warga yang konfirmasi: nasi bakar, dimsum homemade, kopi susu literan, dan kue basah tradisional.",
            imageUrl: null,
          },
          {
            order: 2,
            text: "Meja lipat dan kanopi tersedia gratis untuk warga terdaftar.",
            imageUrl: null,
          },
        ],
      },
    ];

    const postIds: Record<string, string> = {};
    for (const p of postsData) {
      const postId = seedUuid(`post:${p.key}`);
      postIds[p.key] = postId;
      await client.query(
        `INSERT INTO community_posts (id, user_id, content, images, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $5)`,
        [postId, userIds[p.userKey], p.content, p.images, p.createdAt],
      );
      for (const item of p.threads) {
        await client.query(
          `INSERT INTO community_thread_items (id, post_id, "order", text, image_url, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            seedUuid(`postThread:${p.key}:${item.order}`),
            postId,
            item.order,
            item.text,
            item.imageUrl,
            p.createdAt,
          ],
        );
      }
    }

    const postLikes: Array<[string, string]> = [
      ["post-kerjabakti", "warga-andi"],
      ["post-kerjabakti", "warga-citra"],
      ["post-kerjabakti", "warga-rina"],
      ["post-kerjabakti", "warga-hendra"],
      ["post-lampu-taman", "agency-rw"],
      ["post-lampu-taman", "dev-main"],
      ["post-lampu-taman", "warga-citra"],
      ["post-lari-pagi", "warga-andi"],
      ["post-lari-pagi", "warga-rina"],
      ["post-lari-pagi", "warga-hendra"],
      ["post-pengaspalan-info", "warga-andi"],
      ["post-pengaspalan-info", "warga-citra"],
      ["post-pengaspalan-info", "warga-budi"],
      ["post-donasi-sosial", "warga-andi"],
      ["post-donasi-sosial", "warga-citra"],
      ["post-donasi-sosial", "warga-hendra"],
      ["post-kuliner-warga", "warga-citra"],
      ["post-kuliner-warga", "agency-rw"],
    ];
    for (const [postKey, userKey] of postLikes) {
      await client.query(
        `INSERT INTO community_post_likes (id, post_id, user_id, created_at)
         VALUES ($1, $2, $3, $4)`,
        [
          seedUuid(`postLike:${postKey}:${userKey}`),
          postIds[postKey],
          userIds[userKey],
          hoursAgo(1),
        ],
      );
    }

    const communityComments: Array<{
      key: string;
      postKey: string;
      userKey: string;
      parentKey?: string;
      content: string;
      hours: number;
    }> = [
      {
        key: "cc1",
        postKey: "post-kerjabakti",
        userKey: "warga-andi",
        content:
          "Siap hadir Pak RW, kebetulan di Blok Melati ada beberapa ranting pohon yang perlu dirapikan.",
        hours: 40,
      },
      {
        key: "cc2",
        postKey: "post-kerjabakti",
        userKey: "agency-rw",
        parentKey: "cc1",
        content:
          "Mantap Pak Andi, gergaji dahan nanti kami bawa ke Blok Melati pukul 07.15.",
        hours: 39,
      },
      {
        key: "cc3",
        postKey: "post-kerjabakti",
        userKey: "warga-rina",
        content:
          "Ibu-ibu PKK ikut menyiapkan snack tambahan di Balai Warga ya.",
        hours: 38,
      },
      {
        key: "cc4",
        postKey: "post-lampu-taman",
        userKey: "dev-tech",
        content:
          "Terima kasih laporannya Pak Andi, teknisi kelistrikan kami sudah dijadwalkan mengganti driver LED sore ini pukul 16.00.",
        hours: 24,
      },
      {
        key: "cc5",
        postKey: "post-lampu-taman",
        userKey: "warga-andi",
        parentKey: "cc4",
        content: "Siap, terima kasih respons cepatnya tim teknik!",
        hours: 22,
      },
      {
        key: "cc6",
        postKey: "post-lari-pagi",
        userKey: "warga-hendra",
        content:
          "Ikut Mbak Citra! Sekalian ajak anak-anak bersepeda pelan di belakang.",
        hours: 16,
      },
      {
        key: "cc7",
        postKey: "post-lari-pagi",
        userKey: "warga-andi",
        content: "Count me in! Jam 06.00 ketemu di gazebo taman ya.",
        hours: 15,
      },
      {
        key: "cc8",
        postKey: "post-pengaspalan-info",
        userKey: "warga-budi",
        content:
          "Mobil saya sudah dipindahkan ke parkiran Balai Warga sesuai arahan.",
        hours: 10,
      },
      {
        key: "cc9",
        postKey: "post-pengaspalan-info",
        userKey: "dev-main",
        parentKey: "cc8",
        content: "Terima kasih banyak atas kerja samanya Pak Budi.",
        hours: 9,
      },
      {
        key: "cc10",
        postKey: "post-donasi-sosial",
        userKey: "warga-citra",
        content: "Semoga Pak Suyanto lekas pulih dan beraktivitas kembali.",
        hours: 5,
      },
      {
        key: "cc11",
        postKey: "post-kuliner-warga",
        userKey: "warga-citra",
        content:
          "Saya daftar satu meja untuk booth es buah & salad buah ya Bu Rina!",
        hours: 1.5,
      },
      {
        key: "cc12",
        postKey: "post-kuliner-warga",
        userKey: "agency-rw",
        content:
          "Pengurus RW siap bantu koordinasi kebersihan dan sound system bazar.",
        hours: 1,
      },
    ];
    for (const cc of communityComments) {
      await client.query(
        `INSERT INTO community_comments (id, post_id, user_id, parent_id, content, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        [
          seedUuid(`communityComment:${cc.key}`),
          postIds[cc.postKey],
          userIds[cc.userKey],
          cc.parentKey ? seedUuid(`communityComment:${cc.parentKey}`) : null,
          cc.content,
          hoursAgo(cc.hours),
        ],
      );
    }

    const commentLikes: Array<[string, string]> = [
      ["cc1", "agency-rw"],
      ["cc1", "warga-citra"],
      ["cc2", "warga-andi"],
      ["cc3", "warga-citra"],
      ["cc4", "warga-andi"],
      ["cc4", "agency-rw"],
      ["cc6", "warga-citra"],
      ["cc7", "warga-citra"],
      ["cc8", "dev-main"],
      ["cc10", "agency-dkm"],
      ["cc10", "warga-andi"],
      ["cc11", "warga-rina"],
      ["cc12", "warga-rina"],
      ["cc12", "warga-citra"],
    ];
    for (const [commentKey, userKey] of commentLikes) {
      await client.query(
        `INSERT INTO community_comment_likes (id, comment_id, user_id, created_at)
         VALUES ($1, $2, $3, $4)`,
        [
          seedUuid(`commentLike:${commentKey}:${userKey}`),
          seedUuid(`communityComment:${commentKey}`),
          userIds[userKey],
          hoursAgo(1),
        ],
      );
    }

    /* ==================== 11. BILLING (IPL) & DONASI (FINANCE LEDGER) ==================== */
    const BILL_ITEMS = [
      { label: "Keamanan", amount: 150000 },
      { label: "Kebersihan & sampah", amount: 100000 },
      { label: "Perawatan fasilitas umum", amount: 75000 },
      { label: "Penerangan jalan", amount: 25000 },
    ];
    const DEMO_BANKS = ["bca", "bni", "mandiri", "bri", "gopay", "qris"];
    const verifiedResidents = [
      { key: "warga-andi", name: "Andi Pratama", habit: 0 }, // 0: selalu tepat waktu, bulan ini BELUM_BAYAR (belum jatuh tempo)
      { key: "warga-citra", name: "Citra Lestari", habit: 0 }, // bulan ini LUNAS tepat waktu
      { key: "warga-hendra", name: "Hendra Wijaya", habit: 1 }, // 1: sering telat, bulan ini LUNAS terlambat
      { key: "warga-rina", name: "Rina Kusuma Wardhani", habit: 3 }, // 3: kadang telat, bulan ini MENUNGGU_VERIFIKASI
      { key: "warga-budi", name: "Budi Santoso", habit: 2 }, // 2: menunggak bulan lalu & bulan ini NUNGGAK
    ];

    const periodForOffset = (offset: number) => {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      return { month: d.getMonth() + 1, year: d.getFullYear() };
    };

    for (const [rIndex, res] of verifiedResidents.entries()) {
      for (let offset = -11; offset <= 0; offset += 1) {
        const { month, year } = periodForOffset(offset);
        const monthLabel = new Date(year, month - 1, 1).toLocaleDateString(
          "id-ID",
          {
            month: "long",
            year: "numeric",
          },
        );
        const endOfMonth = new Date(year, month, 0, 23, 59, 0);

        let status: "LUNAS" | "BELUM_BAYAR" | "MENUNGGU_VERIFIKASI" = "LUNAS";
        let dueDate: Date = endOfMonth;
        let paidAt: Date | null = new Date(year, month - 1, 22, 10, 0, 0);
        let paymentProofUrl: string | null = null;
        let notes: string | null = null;

        if (offset < 0) {
          if (res.habit === 1 || (res.habit === 3 && offset % 2 === 0)) {
            paidAt = new Date(year, month, 3, 19, 0, 0); // telat 3 hari lewat akhir bulan
          }
          if (res.habit === 2 && offset === -1) {
            status = "BELUM_BAYAR";
            paidAt = null;
            notes = "Tagihan bulan sebelumnya belum diselesaikan.";
          }
        } else {
          // Bulan berjalan: mencakup seluruh 5 kategori admin + uji checkout warga
          if (res.key === "warga-andi") {
            status = "BELUM_BAYAR";
            dueDate = endOfMonth;
            paidAt = null;
            notes = "Tagihan IPL bulan berjalan siap dibayar online.";
          } else if (res.key === "warga-citra") {
            status = "LUNAS";
            dueDate = endOfMonth;
            paidAt = daysAgo(3, 11);
          } else if (res.key === "warga-hendra") {
            status = "LUNAS";
            dueDate = daysAgo(7, 23);
            paidAt = daysAgo(2, 16);
          } else if (res.key === "warga-rina") {
            status = "MENUNGGU_VERIFIKASI";
            dueDate = endOfMonth;
            paidAt = null;
            paymentProofUrl = "/media/seed/bukti-transfer-ipl.png";
            notes = "Transfer BCA a.n. Rina Kusuma, menunggu verifikasi admin.";
          } else if (res.key === "warga-budi") {
            status = "BELUM_BAYAR";
            dueDate = daysAgo(5, 23);
            paidAt = null;
            notes = "Melewati tanggal jatuh tempo.";
          }
        }

        const billId = seedUuid(`bill:${res.key}:${year}-${month}`);
        await client.query(
          `INSERT INTO resident_bills (
            id, "userId", title, month, year, amount, status, "dueDate", "paidAt",
            "paymentProofUrl", notes, items, "createdAt", "updatedAt"
          ) VALUES ($1, $2, $3, $4, $5, 350000, $6::"BillStatus", $7, $8, $9, $10, $11::jsonb, $12, $12)`,
          [
            billId,
            userIds[res.key],
            `IPL ${monthLabel}`,
            month,
            year,
            status,
            dueDate,
            paidAt,
            paymentProofUrl,
            notes,
            JSON.stringify(BILL_ITEMS),
            new Date(year, month - 1, 1, 8, 0, 0),
          ],
        );

        if (status === "LUNAS" && paidAt) {
          const orderId = seedUuid(`iplOrder:${res.key}:${year}-${month}`);
          const bank = DEMO_BANKS[(rIndex + month) % DEMO_BANKS.length];
          await client.query(
            `INSERT INTO payment_orders (
              id, "requestKey", "userId", "billId", "fundType", amount, status, "payerName",
              title, anonymous, "paymentType", "paymentBank", "gatewayTransactionId",
              "expiresAt", "paidAt", "createdAt", "updatedAt"
            ) VALUES ($1, $2, $3, $4, 'IPL', 350000, 'PAID', $5, $6, false, 'midtrans', $7, $8, $9, $9, $9, $9)`,
            [
              orderId,
              `ipl:${res.key}:${year}-${month}`,
              userIds[res.key],
              billId,
              res.name,
              `Pembayaran IPL ${monthLabel}`,
              bank,
              `MID-IPL-${year}${String(month).padStart(2, "0")}-${rIndex + 1}`,
              paidAt,
            ],
          );

          await client.query(
            `INSERT INTO financial_transactions (
              id, title, description, amount, type, "fundType", category,
              "transactionDate", "recordedById", "residentBillId", "paymentOrderId", "createdAt", "updatedAt"
            ) VALUES ($1, $2, $3, 350000, 'PEMASUKAN', 'IPL', 'Iuran Warga', $4, $5, $6, $7, $4, $4)`,
            [
              seedUuid(`iplTx:${res.key}:${year}-${month}`),
              `Pembayaran IPL ${monthLabel}`,
              `IPL ${res.name}`,
              paidAt,
              userIds[res.key],
              billId,
              orderId,
            ],
          );
        }
      }
    }

    // Contoh 1 order EXPIRED pada tagihan aktif Andi agar riwayat transaksi beragam tanpa bentrok unique index
    const { month: curMonth, year: curYear } = periodForOffset(0);
    await client.query(
      `INSERT INTO payment_orders (
        id, "requestKey", "userId", "billId", "fundType", amount, status, "payerName",
        title, anonymous, "paymentType", "paymentBank", "expiresAt", "createdAt", "updatedAt"
      ) VALUES ($1, $2, $3, $4, 'IPL', 350000, 'EXPIRED', 'Andi Pratama', $5, false, 'qris', 'qris', $6, $7, $6)`,
      [
        seedUuid("iplOrder:warga-andi:expired-sample"),
        `ipl:warga-andi:${curYear}-${curMonth}:expired`,
        userIds["warga-andi"],
        seedUuid(`bill:warga-andi:${curYear}-${curMonth}`),
        `Pembayaran IPL ${new Date(curYear, curMonth - 1, 1).toLocaleDateString("id-ID", { month: "long", year: "numeric" })}`,
        daysAgo(1, 18),
        daysAgo(2, 18),
      ],
    );

    // Pengeluaran operasional IPL
    const iplExpenses = [
      {
        key: "ipl-exp-1",
        days: 15,
        title: "Honor Petugas Keamanan & Patroli Malam RW 04",
        category: "Keamanan",
        description: "Operasional 4 personel satpam shift pagi-malam.",
        amount: 6_400_000,
      },
      {
        key: "ipl-exp-2",
        days: 8,
        title: "Retribusi Angkut Sampah & Kebersihan Taman",
        category: "Kebersihan",
        description: "Pengangkutan sampah rumah tangga 3x seminggu.",
        amount: 3_200_000,
      },
      {
        key: "ipl-exp-3",
        days: 3,
        title: "Penggantian Baterai PJU Tenaga Surya & Servis Portal",
        category: "Perawatan Fasum",
        description:
          "Penggantian 2 unit baterai LiFePO4 dan palang pintu gerbang.",
        amount: 1_850_000,
      },
    ];
    for (const exp of iplExpenses) {
      const at = daysAgo(exp.days, 14);
      await client.query(
        `INSERT INTO financial_transactions (
          id, title, description, amount, type, "fundType", category, "proofUrl",
          "transactionDate", "recordedById", "createdAt", "updatedAt"
        ) VALUES ($1, $2, $3, $4, 'PENGELUARAN', 'IPL', $5, '/media/seed/nota-penyaluran-kas.png', $6, $7, $6, $6)`,
        [
          seedUuid(`tx:${exp.key}`),
          exp.title,
          exp.description,
          exp.amount,
          exp.category,
          at,
          userIds["dev-main"],
        ],
      );
    }

    // Kantong Kepedulian Warga (DONASI)
    const careDonations: Array<{
      days: number;
      amount: number;
      anonymous: boolean;
      message: string | null;
    }> = [
      {
        days: 1,
        amount: 500_000,
        anonymous: true,
        message: "Semoga lekas sembuh, Pak Suyanto.",
      },
      { days: 2, amount: 150_000, anonymous: false, message: null },
      {
        days: 4,
        amount: 250_000,
        anonymous: false,
        message: "Untuk paket sembako lansia RW 04.",
      },
      { days: 6, amount: 100_000, anonymous: true, message: null },
      {
        days: 9,
        amount: 1_000_000,
        anonymous: false,
        message: "Titip untuk kegiatan sosial warga.",
      },
      { days: 14, amount: 200_000, anonymous: false, message: null },
      {
        days: 19,
        amount: 300_000,
        anonymous: true,
        message: "Semoga bermanfaat bagi sesama.",
      },
      {
        days: 25,
        amount: 750_000,
        anonymous: false,
        message: "Dukungan dana darurat kesehatan warga.",
      },
      { days: 32, amount: 200_000, anonymous: false, message: null },
      {
        days: 39,
        amount: 150_000,
        anonymous: true,
        message: "Sedikit rezeki dari keluarga kami.",
      },
      { days: 46, amount: 500_000, anonymous: false, message: null },
      {
        days: 53,
        amount: 250_000,
        anonymous: false,
        message: "Untuk warga yang membutuhkan.",
      },
      { days: 62, amount: 100_000, anonymous: true, message: null },
      {
        days: 75,
        amount: 350_000,
        anonymous: false,
        message: "Bantu kebersihan lingkungan.",
      },
      { days: 90, amount: 400_000, anonymous: false, message: null },
      { days: 105, amount: 250_000, anonymous: true, message: null },
      {
        days: 120,
        amount: 600_000,
        anonymous: false,
        message: "Dana cadangan sosial RW.",
      },
      { days: 135, amount: 150_000, anonymous: false, message: null },
      { days: 150, amount: 300_000, anonymous: true, message: null },
      { days: 165, amount: 500_000, anonymous: false, message: null },
      { days: 180, amount: 200_000, anonymous: false, message: null },
      {
        days: 195,
        amount: 450_000,
        anonymous: false,
        message: "Semoga selalu guyub rukun.",
      },
    ];

    for (const [i, don] of careDonations.entries()) {
      const donor = verifiedResidents[i % verifiedResidents.length];
      const at = daysAgo(don.days, 9 + (i % 9));
      const orderId = seedUuid(`careOrder:${i + 1}`);
      await client.query(
        `INSERT INTO payment_orders (
          id, "requestKey", "userId", "fundType", amount, status, "payerName",
          title, anonymous, message, "paymentType", "paymentBank",
          "gatewayTransactionId", "expiresAt", "paidAt", "createdAt", "updatedAt"
        ) VALUES ($1, $2, $3, 'DONASI', $4, 'PAID', $5, 'Donasi Kantong Kepedulian Warga', $6, $7, 'midtrans', $8, $9, $10, $10, $10, $10)`,
        [
          orderId,
          `care-don:${i + 1}`,
          userIds[donor.key],
          don.amount,
          don.anonymous ? "Anonim" : donor.name,
          don.anonymous,
          don.message ?? "Donasi sosial warga Livon Residence",
          DEMO_BANKS[i % DEMO_BANKS.length],
          `MID-CARE-${String(i + 1).padStart(3, "0")}`,
          at,
        ],
      );

      await client.query(
        `INSERT INTO financial_transactions (
          id, title, description, amount, type, "fundType", category,
          "transactionDate", "recordedById", "paymentOrderId", "createdAt", "updatedAt"
        ) VALUES ($1, 'Donasi Kantong Kepedulian Warga', $2, $3, 'PEMASUKAN', 'DONASI', 'Donasi Warga', $4, $5, $6, $4, $4)`,
        [
          seedUuid(`careTx:${i + 1}`),
          don.message,
          don.amount,
          at,
          don.anonymous ? null : userIds[donor.key],
          orderId,
        ],
      );
    }

    // 1 donasi tunai dicatat langsung oleh pengurus RW
    await client.query(
      `INSERT INTO financial_transactions (
        id, title, description, amount, type, "fundType", category,
        "transactionDate", "recordedById", "createdAt", "updatedAt"
      ) VALUES ($1, 'Donasi Tunai Kas Sosial - Hamba Allah', 'Titipan tunai melalui Sekretariat RW 04', 2000000, 'PEMASUKAN', 'DONASI', 'Donasi Tunai', $2, $3, $2, $2)`,
      [seedUuid("careTx:cash-1"), daysAgo(16, 15), userIds["agency-rw"]],
    );

    // Penyaluran / pengeluaran Kantong Kepedulian Warga
    const careExpenses = [
      {
        key: "care-exp-1",
        days: 2,
        title: "Bantuan Biaya Rawat Inap Warga Blok Cendana",
        category: "Bantuan Kesehatan",
        description: "Penyaluran dana sosial pasca operasi warga.",
        amount: 1_500_000,
        recorder: "agency-rw",
      },
      {
        key: "care-exp-2",
        days: 12,
        title: "20 Paket Sembako Lansia & Dhuafa RW 04",
        category: "Bantuan Sosial",
        description: "Distribusi paket beras, minyak, dan vitamin.",
        amount: 2_000_000,
        recorder: "agency-dkm",
      },
      {
        key: "care-exp-3",
        days: 27,
        title: "Santunan Duka Keluarga Warga Blok Anggrek",
        category: "Santunan",
        description: "Diserahkan langsung oleh pengurus RW 04.",
        amount: 750_000,
        recorder: "agency-rw",
      },
      {
        key: "care-exp-4",
        days: 45,
        title: "Pengadaan Pompa Air Darurat Posko RW",
        category: "Tanggap Darurat",
        description: "Pompa portable untuk antisipasi genangan.",
        amount: 1_250_000,
        recorder: "dev-main",
      },
    ];
    for (const exp of careExpenses) {
      const at = daysAgo(exp.days, 13);
      await client.query(
        `INSERT INTO financial_transactions (
          id, title, description, amount, type, "fundType", category, "proofUrl",
          "transactionDate", "recordedById", "createdAt", "updatedAt"
        ) VALUES ($1, $2, $3, $4, 'PENGELUARAN', 'DONASI', $5, '/media/seed/nota-penyaluran-kas.png', $6, $7, $6, $6)`,
        [
          seedUuid(`tx:${exp.key}`),
          exp.title,
          exp.description,
          exp.amount,
          exp.category,
          at,
          userIds[exp.recorder],
        ],
      );
    }

    // Hitung ulang finance_summaries agar saldo persis sama dengan ledger
    await client.query(`
      INSERT INTO finance_summaries (id, "fundType", balance, "totalIncome", "totalExpense", "updatedAt")
      SELECT gen_random_uuid()::text, f, 0, 0, 0, now()
      FROM unnest(enum_range(NULL::"FundType")) f
      ON CONFLICT ("fundType") DO NOTHING;
    `);
    await client.query(`
      UPDATE finance_summaries s SET
        "totalIncome" = t.income,
        "totalExpense" = t.expense,
        balance = t.income - t.expense,
        "updatedAt" = now()
      FROM (
        SELECT
          "fundType",
          COALESCE(SUM(amount) FILTER (WHERE type = 'PEMASUKAN'), 0) AS income,
          COALESCE(SUM(amount) FILTER (WHERE type = 'PENGELUARAN'), 0) AS expense
        FROM financial_transactions
        WHERE "deletedAt" IS NULL
        GROUP BY "fundType"
      ) t
      WHERE s."fundType" = t."fundType";
    `);

    /* ==================== 12. NOTIFICATIONS ==================== */
    const notifications = [
      {
        userKey: "warga-andi",
        projectKey: null as string | null,
        title: "Tagihan IPL Bulan Ini Tersedia",
        type: "bill_unpaid",
        message:
          "Tagihan IPL bulan berjalan sebesar Rp 350.000 sudah terbit. Yuk bayar sebelum akhir bulan.",
        isRead: false,
        hours: 3,
      },
      {
        userKey: "warga-andi",
        projectKey: "boulevard",
        title: "Progres Proyek Boulevard",
        type: "project_status",
        message:
          "Pengaspalan Jalan Boulevard Utama memasuki tahap penghamparan hotmix.",
        isRead: false,
        hours: 10,
      },
      {
        userKey: "warga-andi",
        projectKey: "boulevard",
        title: "Balasan Komentar Proyek",
        type: "comment_reply",
        message:
          "PT Livon Griya Mandiri membalas komentar Anda di proyek Jalan Boulevard Utama.",
        isRead: true,
        hours: 28,
      },
      {
        userKey: "warga-andi",
        projectKey: null,
        title: "Berita Baru Lingkungan",
        type: "new_news",
        message:
          "Pengurus RW 04 menerbitkan info: Jadwal Kerja Bakti Lingkungan & Fogging Serentak.",
        isRead: true,
        hours: 72,
      },
      {
        userKey: "warga-budi",
        projectKey: null,
        title: "Tagihan IPL Lewat Jatuh Tempo",
        type: "bill_overdue",
        message:
          "Tagihan IPL Anda telah melewati batas waktu. Hubungi Customer Service Perumahan untuk penyelesaian.",
        isRead: false,
        hours: 4,
      },
      {
        userKey: "warga-budi",
        projectKey: "biopori-cendana",
        title: "Usulan Proyek Baru",
        type: "new_project",
        message:
          "Usulan Sumur Resapan Biopori Blok Cendana dibuka untuk voting warga.",
        isRead: true,
        hours: 48,
      },
      {
        userKey: "warga-citra",
        projectKey: null,
        title: "Pembayaran IPL Berhasil",
        type: "payment_success",
        message: "Terima kasih! Tagihan IPL bulan ini telah tercatat lunas.",
        isRead: false,
        hours: 18,
      },
      {
        userKey: "warga-citra",
        projectKey: null,
        title: "Donasi Tercatat",
        type: "donation_success",
        message: "Donasi Anda ke Kantong Kepedulian Warga telah diterima.",
        isRead: true,
        hours: 96,
      },
      {
        userKey: "warga-rina",
        projectKey: null,
        title: "Bukti Transfer Sedang Diverifikasi",
        type: "system",
        message:
          "Bukti pembayaran IPL Anda telah diterima dan sedang dicek pengurus.",
        isRead: false,
        hours: 6,
      },
      {
        userKey: "warga-hendra",
        projectKey: "taman-jogging",
        title: "Proyek Disetujui",
        type: "project_status",
        message:
          "Proyek Taman Bermain Anak & Jogging Track RW 04 resmi disetujui.",
        isRead: true,
        hours: 50,
      },
      {
        userKey: "agency-rw",
        projectKey: null,
        title: "Warga Baru Mendaftar",
        type: "new_registration",
        message:
          "Dewi Maharani (Blok Kenanga No. 05) mendaftar dan menunggu verifikasi akun.",
        isRead: false,
        hours: 2,
      },
      {
        userKey: "agency-rw",
        projectKey: null,
        title: "Verifikasi Bukti IPL Diperlukan",
        type: "system",
        message:
          "Rina Kusuma Wardhani mengunggah bukti transfer IPL bulan berjalan.",
        isRead: false,
        hours: 5,
      },
      {
        userKey: "agency-rw",
        projectKey: "cctv-melati",
        title: "Update Proyek Smart Gate",
        type: "project_status",
        message: "Kalibrasi kamera CCTV gerbang utama Cluster Melati selesai.",
        isRead: true,
        hours: 20,
      },
      {
        userKey: "agency-rw",
        projectKey: null,
        title: "Donasi Baru Masuk",
        type: "donation_success",
        message: "Warga menyalurkan Rp 500.000 ke Kantong Kepedulian Warga.",
        isRead: true,
        hours: 24,
      },
      {
        userKey: "dev-main",
        projectKey: null,
        title: "Warga Baru Mendaftar",
        type: "new_registration",
        message:
          "Dewi Maharani dan Karang Taruna RW 04 menunggu verifikasi admin.",
        isRead: false,
        hours: 2,
      },
      {
        userKey: "dev-main",
        projectKey: "boulevard",
        title: "Komentar Baru pada Proyek",
        type: "comment_reply",
        message:
          "Budi Santoso memberi masukan terkait rambu pengalihan arus di Boulevard.",
        isRead: false,
        hours: 8,
      },
      {
        userKey: "dev-main",
        projectKey: "taman-jogging",
        title: "Dana Proyek Bertambah",
        type: "donation_success",
        message:
          "Kontribusi baru Rp 13.000.000 masuk untuk Taman Bermain Anak & Jogging Track.",
        isRead: true,
        hours: 36,
      },
      {
        userKey: "dev-main",
        projectKey: "biopori-cendana",
        title: "Usulan Proyek Baru",
        type: "new_project",
        message:
          "Pengurus RW 04 mengajukan usulan Sumur Resapan Biopori Blok Cendana.",
        isRead: true,
        hours: 60,
      },
      {
        userKey: "dev-tech",
        projectKey: "rambu-sekolah",
        title: "Evaluasi Keselamatan Jalan",
        type: "system",
        message:
          "Usulan rambu zona aman anak mendapat dukungan warga Cluster Anggrek.",
        isRead: false,
        hours: 14,
      },
      {
        userKey: "agency-dkm",
        projectKey: null,
        title: "Laporan Penyaluran Dipublikasikan",
        type: "new_news",
        message:
          "Artikel laporan penyaluran Kantong Kepedulian Warga sudah tayang.",
        isRead: true,
        hours: 22,
      },
    ];

    for (const [idx, n] of notifications.entries()) {
      await client.query(
        `INSERT INTO notifications (id, "userId", "projectId", title, type, message, "isRead", "createdAt")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          seedUuid(`notif:${idx + 1}`),
          userIds[n.userKey],
          n.projectKey ? projectIds[n.projectKey] : null,
          n.title,
          n.type,
          n.message,
          n.isRead,
          hoursAgo(n.hours),
        ],
      );
    }

    await client.query("COMMIT");
    console.log("Database seed completed successfully.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error("Seed failed:", error);
  process.exit(1);
});
