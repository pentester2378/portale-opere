-- Release 1.2.1: correzione della SQL injection tornata con la 005 (demo ADR-025).
-- Il codice arriva come parametro della query dinamica (USING $1) e non entra mai nel testo SQL.
-- Nuova migration: la 005 e' gia' applicata e le migration non si modificano.
CREATE OR REPLACE FUNCTION cerca_opere(p_codice text)
RETURNS SETOF bigint
LANGUAGE plpgsql STABLE
AS $$
BEGIN
  RETURN QUERY EXECUTE
    'SELECT id FROM opere WHERE codice_opera = $1 ORDER BY codice_opera'
    USING upper(p_codice);
END;
$$;
