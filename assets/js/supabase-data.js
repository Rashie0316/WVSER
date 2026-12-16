const SUPABASE_URL = 'https://swgowcyhchrvzkuqhfdb.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Mha87wnqBQlSFxRlLKbhOg_Qc4L8ECa';

async function loadWVFromSupabase() {
  if (!window.supabase || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    return typeof WV !== 'undefined' ? WV : null;
  }

  const client = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

  const [
    { data: indicators, error: indErr },
    { data: observations, error: obsErr },
    { data: grdpRows, error: grdpErr },
    { data: infRows, error: infErr },
    { data: popRows, error: popErr },
    { data: povRows, error: povErr },
  ] = await Promise.all([
    client.from('indicators').select('*'),
    client.from('indicator_observations').select('*'),
    client.from('grdp_series').select('*'),
    client.from('inflation_series').select('*'),
    client.from('population_series').select('*'),
    client.from('poverty_series').select('*'),
  ]);

  const firstErr = indErr || obsErr || grdpErr || infErr || popErr || povErr;
  if (firstErr) {
    console.warn('Supabase load failed, falling back to local WV:', firstErr.message);
    return typeof WV !== 'undefined' ? WV : null;
  }

  const base = typeof WV !== 'undefined' ? structuredClone(WV) : {
    meta: {
      region: 'Western Visayas (Region VI)',
      prepared: 'November 2026',
      note: '',
      sources: [],
    },
    grdp: { unitLabel: "PHP '000, at constant prices", growth: [], level: [], regions: [] },
    inflation: { annual: [], monthly: [], provincial: [] },
    population: { asOf: 'July 1, 2024', total2024: 4861911, national: 112729484, nationalShare: 4.3, nationalRank: 11, totalRegions: 18, censusTrend: [], geos: [], boundaryNote: '', regionalPGR2020_2024: 0.68 },
    poverty: { source: 'PSA 2023 Full Year Official Poverty Statistics', measure: 'Poverty incidence among families (%)', years: [2018, 2021, 2023], region: [], national: [], fallbackFamilies: 119000, thresholdsPHP: [], geos: [], notes: [] },
    sectors: {},
  };

  // Rebuild GRDP
  if (grdpRows?.length) {
    const unitLabel = grdpRows.find((r) => r.unit_label)?.unit_label ?? base.grdp.unitLabel;
    const wvGrowth = grdpRows
      .filter((r) => r.series_type === 'growth' && r.geo_code === 'WV')
      .sort((a, b) => a.year - b.year)
      .map((r) => ({ year: r.year, value: r.value }));
    const wvLevel = grdpRows
      .filter((r) => r.series_type === 'level' && r.geo_code === 'WV')
      .sort((a, b) => a.year - b.year)
      .map((r) => ({ year: r.year, value: r.value }));

    const regionMap = new Map();
    for (const r of grdpRows) {
      if (r.series_type === 'growth' && r.geo_code !== 'WV') {
        if (!regionMap.has(r.geo_code)) {
          regionMap.set(r.geo_code, { geo: r.geo_code, geoName: r.geo_name, growth: {} });
        }
        regionMap.get(r.geo_code).growth[String(r.year)] = r.value;
      }
    }

    base.grdp = {
      unitLabel,
      growth: wvGrowth,
      level: wvLevel,
      regions: Array.from(regionMap.values()),
    };
  }

  // Rebuild Inflation
  if (infRows?.length) {
    const annual = infRows
      .filter((r) => r.granularity === 'annual')
      .sort((a, b) => a.year - b.year)
      .map((r) => ({ year: r.year, value: r.value }));

    const monthly = infRows
      .filter((r) => r.granularity === 'monthly')
      .map((r) => ({ label: r.period_label, value: r.value }));

    const provMap = new Map();
    for (const r of infRows) {
      if (r.granularity === 'provincial') {
        if (!provMap.has(r.geo_code)) {
          provMap.set(r.geo_code, { geo: r.geo_code, name: r.geo_name, values: {} });
        }
        provMap.get(r.geo_code).values[String(r.year)] = r.value;
      }
    }

    base.inflation = {
      annual,
      monthly,
      provincial: Array.from(provMap.values()),
    };
  }

  // Rebuild Population
  if (popRows?.length) {
    const censusTrend = popRows
      .filter((r) => r.record_type === 'census_trend')
      .sort((a, b) => a.year - b.year)
      .map((r) => ({ year: r.year, pop: Number(r.population) }));

    const pop2024Row = censusTrend.find((t) => t.year === 2024);
    if (pop2024Row) {
      base.population.total2024 = pop2024Row.pop;
    }

    const pgrRow = popRows.find((r) => r.record_type === 'census_trend' && r.pgr_2020_2024 != null);
    if (pgrRow) {
      base.population.regionalPGR2020_2024 = pgrRow.pgr_2020_2024;
    }

    base.population.censusTrend = censusTrend;
    base.population.geos = popRows
      .filter((r) => r.record_type === 'lgu_2024')
      .map((r) => ({
        name: r.geo_name,
        type: r.geo_type,
        pop2024: Number(r.population),
        pgr2020_2024: r.pgr2020_2024,
      }));
  }

  // Rebuild Poverty
  if (povRows?.length) {
    const yearsSet = new Set(povRows.map((r) => r.year));
    const years = Array.from(yearsSet).sort((a, b) => a - b);

    const regionByYear = new Map(
      povRows.filter((r) => r.scope_type === 'region').map((r) => [r.year, r])
    );
    const nationalByYear = new Map(
      povRows.filter((r) => r.scope_type === 'national').map((r) => [r.year, r])
    );

    base.poverty.years = years;
    base.poverty.region = years.map((y) => regionByYear.get(y)?.poverty_incidence ?? null);
    base.poverty.national = years.map((y) => nationalByYear.get(y)?.poverty_incidence ?? null);
    base.poverty.thresholdsPHP = years.map((y) => regionByYear.get(y)?.threshold_php ?? null);

    const geoNames = Array.from(
      new Set(povRows.filter((r) => r.scope_type === 'geo').map((r) => r.geo_name))
    );
    base.poverty.geos = geoNames.map((name) => {
      const byYr = new Map(
        povRows
          .filter((r) => r.scope_type === 'geo' && r.geo_name === name)
          .map((r) => [r.year, r.poverty_incidence])
      );
      return {
        name,
        values: years.map((y) => byYr.get(y) ?? null),
      };
    });
  }

  // Rebuild Sectors & Indicators
  if (indicators?.length) {
    const obsByIndicator = new Map();
    for (const o of observations ?? []) {
      if (!obsByIndicator.has(o.indicator_id)) {
        obsByIndicator.set(o.indicator_id, []);
      }
      obsByIndicator.get(o.indicator_id).push(o);
    }

    const sectorsObj = {};
    for (const ind of indicators) {
      if (!sectorsObj[ind.sector_key]) {
        sectorsObj[ind.sector_key] = {
          name: ind.sector_name,
          indicators: [],
        };
      }

      const indObs = obsByIndicator.get(ind.id) ?? [];
      const regionObs = indObs
        .filter((o) => o.scope_type === 'region')
        .sort((a, b) => a.year - b.year)
        .map((o) => ({ year: o.year, value: o.value }));

      const geoMap = new Map();
      for (const o of indObs.filter((x) => x.scope_type === 'geo')) {
        if (!geoMap.has(o.geo_code)) {
          geoMap.set(o.geo_code, {
            geo: o.geo_code,
            name: o.geo_name,
            level: o.geo_level,
            values: {},
          });
        }
        geoMap.get(o.geo_code).values[String(o.year)] = o.value;
      }

      sectorsObj[ind.sector_key].indicators.push({
        id: ind.id,
        name: ind.name,
        desc: ind.desc_text,
        unit: ind.unit,
        agency: ind.agency,
        freq: ind.freq,
        direction: ind.direction,
        region: regionObs.length ? regionObs : null,
        geos: Array.from(geoMap.values()),
      });
    }

    base.sectors = sectorsObj;
  }

  return base;
}

window.loadWVFromSupabase = loadWVFromSupabase;
