const foodProduct = (() => {
  const number = new Intl.NumberFormat('ru-RU', {maximumFractionDigits: 1});
  const fields = [['kcal', '', ' ккал'], ['protein', 'Б ', ' г'], ['fat', 'Ж ', ' г'], ['carbs', 'У ', ' г']];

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

  function nutrition(card, amount) {
    const {basis, values, variants} = card;
    if (!basis || (!values && !variants?.length) || (amount && amount.unit !== basis)) return '';
    const min = amount?.min ?? 100, max = amount?.max ?? 100;
    return fields.flatMap(([field, prefix, suffix]) => {
      const amounts = (values ? [values[field]] : variants.map(variant => variant.values[field])).filter(Number.isFinite);
      return amounts.length ? [prefix + range(Math.min(...amounts) * min / 100, Math.max(...amounts) * max / 100) + suffix] : [];
    }).join(' · ');
  }

  return {key, portion, nutrition};
})();
