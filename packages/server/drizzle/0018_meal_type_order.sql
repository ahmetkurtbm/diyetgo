-- Eski hesaplar beş öğünle ve 10'ar aralıklı sırayla açılıyordu; demo yedeğinden gelen öğünlerin sırası ise 1-6'ydı.
-- Bu yüzden yedek aktarılınca ara öğünler Kahvaltı'nın önüne geçti. Yalnızca adı ve sırası elle değiştirilmemiş
-- öğünler düzeltilir; hiçbir öğün silinmez. Değişiklikler geçmişe işlenir ki cihazlar eşitlemede alsın.
DO $$
DECLARE
  account record;
  snack record;
  new_id uuid;
  stamp timestamptz := date_trunc('milliseconds', now());
  iso constant text := 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"';
BEGIN
  FOR account IN
    SELECT u.id, u.revision FROM users u
    WHERE EXISTS (SELECT 1 FROM meal_types m WHERE m.owner_id = u.id AND m.name = 'Kahvaltı' AND m.sort_order = 10)
    ORDER BY u.id FOR UPDATE OF u
  LOOP
    CREATE TEMP TABLE fixed ON COMMIT DROP AS
      SELECT m.*, m.name AS new_name, m.sort_order AS new_order, m.archived_at AS new_archived FROM meal_types m WHERE m.owner_id = account.id;

    -- Yedekten gelenler hesabın aralığına taşınır.
    UPDATE fixed SET new_order = sort_order * 10
      WHERE (name, sort_order) IN (('Ara öğün 1', 2), ('Öğle', 3), ('Ara öğün 2', 4), ('Akşam', 5), ('Gece ara öğünü', 6));

    -- Eski varsayılan ara öğünler yeni adını alır; o adda öğün zaten varsa ve bu hiç kullanılmamışsa arşivlenir.
    FOR snack IN SELECT * FROM (VALUES ('Ara öğün (sabah)', 20, 'Ara öğün 1'), ('Ara öğün (ikindi)', 40, 'Ara öğün 2')) AS v(old_name, old_order, better) LOOP
      IF NOT EXISTS (SELECT 1 FROM fixed f WHERE f.name = snack.better) THEN
        UPDATE fixed SET new_name = snack.better WHERE name = snack.old_name AND sort_order = snack.old_order;
      ELSE
        UPDATE fixed f SET new_archived = coalesce(f.archived_at, stamp)
          WHERE f.name = snack.old_name AND f.sort_order = snack.old_order
            AND NOT EXISTS (SELECT 1 FROM plan_meals p WHERE p.owner_id = account.id AND p.meal_type_id = f.id)
            AND NOT EXISTS (SELECT 1 FROM meal_plans p WHERE p.owner_id = account.id AND p.weekly_quotas::text LIKE '%' || f.id::text || '%');
      END IF;
    END LOOP;

    INSERT INTO record_changes (owner_id, revision, collection, record_id, deleted, previous, changed_at)
      SELECT account.id, account.revision + 1, 'mealTypes', f.id, false,
        jsonb_build_object(
          'id', f.id, 'name', f.name, 'sortOrder', f.sort_order,
          'createdAt', to_char(f.created_at AT TIME ZONE 'UTC', iso), 'updatedAt', to_char(f.updated_at AT TIME ZONE 'UTC', iso),
          'archivedAt', to_char(f.archived_at AT TIME ZONE 'UTC', iso)),
        stamp
      FROM fixed f WHERE (f.name, f.sort_order, f.archived_at) IS DISTINCT FROM (f.new_name, f.new_order, f.new_archived);
    UPDATE meal_types m SET name = f.new_name, sort_order = f.new_order, archived_at = f.new_archived, updated_at = stamp
      FROM fixed f WHERE m.id = f.id AND (f.name, f.sort_order, f.archived_at) IS DISTINCT FROM (f.new_name, f.new_order, f.new_archived);

    IF NOT EXISTS (SELECT 1 FROM fixed f WHERE f.name ILIKE '%gece%') THEN
      INSERT INTO meal_types (owner_id, name, sort_order, created_at, updated_at) VALUES (account.id, 'Gece ara öğünü', 60, stamp, stamp) RETURNING id INTO new_id;
      INSERT INTO record_changes (owner_id, revision, collection, record_id, deleted, previous, changed_at)
        VALUES (account.id, account.revision + 1, 'mealTypes', new_id, false, NULL, stamp);
    END IF;

    UPDATE users u SET revision = account.revision + 1
      WHERE u.id = account.id AND EXISTS (SELECT 1 FROM record_changes c WHERE c.owner_id = account.id AND c.revision = account.revision + 1);
    DROP TABLE fixed;
  END LOOP;
END $$;
