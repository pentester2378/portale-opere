-- Release 1.1.1: correzione della SQL injection in cerca_opere (demo S2, strada A).
-- Il codice arriva come parametro della query dinamica (USING $1) e non entra mai nel testo SQL.
-- Nuova migration: la 003 e' gia' applicata e le migration non si modificano.
CREATE OR REPLACE FUNCTION cerca_opere(p_codice text)
RETURNS SETOF bigint
LANGUAGE plpgsql STABLE
AS $$
BEGIN
  RETURN QUERY EXECUTE
    'SELECT id FROM opere WHERE codice_opera = $1 ORDER BY codice_opera'
    USING p_codice;
END;
$$;
