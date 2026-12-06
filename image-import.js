'use strict';

const PixelArtwork = (() => {
  function bucket(samples) {
    const min = [255, 255, 255], max = [0, 0, 0];
    for (const color of samples) {
      for (let channel = 0; channel < 3; channel++) {
        min[channel] = Math.min(min[channel], color[channel]);
        max[channel] = Math.max(max[channel], color[channel]);
      }
    }
    const ranges = max.map((value, channel) => value - min[channel]);
    const range = Math.max(...ranges);
    return {samples, range, axis: ranges.indexOf(range)};
  }

  function quantize(rgba) {
    const colors = [];
    for (let i = 0; i < rgba.length; i += 4) colors.push([rgba[i], rgba[i+1], rgba[i+2]]);
    const nonblack = colors.filter(color => color.some(Boolean));
    const buckets = nonblack.length ? [bucket(nonblack)] : [];

    // Reserve black for the uncovered area and adapt the other colors to the photo.
    while (buckets.length && buckets.length < 15) {
      let largest = 0;
      for (let i = 1; i < buckets.length; i++) {
        if (buckets[i].range > buckets[largest].range) largest = i;
      }
      const {samples, range, axis} = buckets[largest];
      if (!range) break;
      samples.sort((first, second) => first[axis] - second[axis]);
      const middle = Math.floor(samples.length / 2);
      buckets.splice(largest, 1, bucket(samples.slice(0, middle)), bucket(samples.slice(middle)));
    }

    const palette = [[0, 0, 0], ...buckets.map(({samples}) => {
      const sums = [0, 0, 0];
      for (const [r, g, b] of samples) { sums[0] += r; sums[1] += g; sums[2] += b; }
      return sums.map(sum => Math.round(sum / samples.length));
    })];
    const pixels = colors.map(([r, g, b]) => {
      let nearest = 0, best = Infinity;
      palette.forEach(([pr, pg, pb], index) => {
        const distance = (r-pr)**2 + (g-pg)**2 + (b-pb)**2;
        if (distance < best) { nearest = index; best = distance; }
      });
      return nearest.toString(16);
    }).join('');
    return {palette: palette.map(color => color.map(value => value.toString(16).padStart(2, '0')).join('')), pixels};
  }

  function cropRegion(image, x = 0.5, y = 0.5, zoom = 1) {
    const {artworkWidth: width, artworkHeight: height} = TC002;
    const scale = Math.min(image.width / width, image.height / height) / zoom;
    const cropWidth = width * scale, cropHeight = height * scale;
    return {left: (image.width - cropWidth) * x, top: (image.height - cropHeight) * y,
      width: cropWidth, height: cropHeight};
  }

  function convert(image, crop) {
    const {artworkWidth: width, artworkHeight: height} = TC002;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#000000';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = 'high';
    if (crop) {
      context.drawImage(image, crop.left, crop.top, crop.width, crop.height, 0, 0, width, height);
    } else {
      const scale = Math.min(width / image.width, height / image.height);
      const w = Math.max(1, Math.round(image.width * scale));
      const h = Math.max(1, Math.round(image.height * scale));
      context.drawImage(image, Math.floor((width-w)/2), Math.floor((height-h)/2), w, h);
    }
    return quantize(context.getImageData(0, 0, width, height).data);
  }

  function showCrop(canvas, image, frame) {
    const scale = Math.min(320 / image.width, 192 / image.height);
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext('2d');
    context.fillStyle = '#000000';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const x = frame.left * width / image.width, y = frame.top * height / image.height;
    const w = frame.width * width / image.width, h = frame.height * height / image.height;
    context.fillStyle = '#00000088';
    context.fillRect(0, 0, width, y);
    context.fillRect(0, y+h, width, height-y-h);
    context.fillRect(0, y, x, h);
    context.fillRect(x+w, y, width-x-w, h);
    context.strokeStyle = '#d2f9a5';
    context.strokeRect(x + 0.5, y + 0.5, Math.max(0,w-1), Math.max(0,h-1));
  }

  return {convert, cropRegion, showCrop};
})();
