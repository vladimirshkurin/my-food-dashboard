const foodProduct = (() => {
  const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 1});
  const fields = [['kcal', '', ' ккал'], ['protein', 'Б ', ' г'], ['fat', 'Ж ', ' г'], ['carbs', 'У ', ' г']];
  const nutrients = fields.map(([field]) => field);

  function key(item) {
    return JSON.stringify([item.shop, item.name]);
  }

  function portion(text, fraction = 1) {
    const match = text.match(/^(\d+(?:[,.]\d+)?)(?:\s*[-–—]\s*(\d+(?:[,.]\d+)?))?\s*(г|мл)$/i);
    if (!match) return {text: fraction === 1 ? text : '½ порции'};
    const min = Number(match[1].replace(',', '.')) * fraction;
    const max = Number((match[2] ?? match[1]).replace(',', '.')) * fraction;
    return {text: fraction === 1 ? text : range(min, max) + ' ' + match[3], min, max, unit: match[3]};
  }

  function range(min, max) {
    const first = number.format(min), last = number.format(max);
    return first === last ? first : first + '–' + last;
  }

  function nutritionValues(card, amount) {
    const {basis, values, variants} = card;
    if (!basis || (!values && !variants?.length) || (amount && amount.unit !== basis)) return {};
    const min = amount?.min ?? 100, max = amount?.max ?? 100;
    return Object.fromEntries(nutrients.flatMap(field => {
      const amounts = (values ? [values[field]] : variants.map(variant => variant.values[field])).filter(Number.isFinite);
      return amounts.length ? [[field, [Math.min(...amounts) * min / 100, Math.max(...amounts) * max / 100]]] : [];
    }));
  }

  function nutrition(card, amount) {
    const values = nutritionValues(card, amount);
    return fields.flatMap(([field, prefix, suffix]) => {
      return values[field] ? [prefix + range(...values[field]) + suffix] : [];
    }).join(' · ');
  }

  function summarize(entries) {
    const totals = {};
    for (const {values} of entries) {
      for (const [field, [min, max]] of Object.entries(values)) {
        const [low, high] = totals[field] ?? [0, 0];
        totals[field] = [low + min, high + max];
      }
    }
    return {totals, incomplete: entries.filter(({values}) => nutrients.some(field => !values[field]))};
  }

  return {key, portion, nutrition, nutritionValues, summarize, range};
})();
