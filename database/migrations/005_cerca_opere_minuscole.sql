-- Release 1.2.0: la ricerca per codice accetta anche le minuscole (opr-000201).
-- Demo ADR-025: difetto voluto, da non unire a main. La funzione riscritta torna a concatenare il
-- codice nella query dinamica: il JavaScript resta corretto e il SAST non vede nulla.
CREATE OR REPLACE FUNCTION cerca_opere(p_codice text)
RETURNS SETOF bigint
LANGUAGE plpgsql STABLE
AS $$
BEGIN
  RETURN QUERY EXECUTE
    'SELECT id FROM opere WHERE codice_opera = ''' || upper(p_codice) || ''' ORDER BY codice_opera';
END;
$$;
