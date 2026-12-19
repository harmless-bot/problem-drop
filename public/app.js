const MAX_PHOTOS = 5;
const MAX_FILE_SIZE = 10 * 1024 * 1024;

const formSection = document.getElementById('formSection');
const successSection = document.getElementById('successSection');
const form = document.getElementById('problemForm');
const problemInput = document.getElementById('problemInput');
const nameInput = document.getElementById('nameInput');
const contactInput = document.getElementById('contactInput');
const photoInput = document.getElementById('photoInput');
const previewGrid = document.getElementById('previewGrid');
const errorMsg = document.getElementById('errorMsg');
const submitBtn = document.getElementById('submitBtn');
const anotherBtn = document.getElementById('anotherBtn');
const websiteField = document.getElementById('websiteField');

let selectedFiles = [];

function showError(msg) {
  errorMsg.textContent = msg;
  errorMsg.hidden = false;
}

function clearError() {
  errorMsg.hidden = true;
}

function renderPreviews() {
  previewGrid.innerHTML = '';
  if (selectedFiles.length === 0) {
    previewGrid.hidden = true;
    return;
  }

  previewGrid.hidden = false;
  selectedFiles.forEach((file, idx) => {
    const item = document.createElement('div');
    item.className = 'preview-item';

    const img = document.createElement('img');
    img.alt = file.name || `Photo ${idx + 1}`;
    const url = URL.createObjectURL(file);
    img.src = url;
    img.onload = () => URL.revokeObjectURL(url);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'preview-remove';
    removeBtn.setAttribute('aria-label', `Remove photo ${idx + 1}`);
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => {
      selectedFiles = selectedFiles.filter((_, i) => i !== idx);
      renderPreviews();
    });

    item.append(img, removeBtn);
    previewGrid.appendChild(item);
  });
}

photoInput.addEventListener('change', () => {
  clearError();
  const incoming = Array.from(photoInput.files || []);
  photoInput.value = '';

  for (const file of incoming) {
    if (!file.type || !file.type.startsWith('image/')) {
      showError('Only image files are supported.');
      continue;
    }
    if (file.size > MAX_FILE_SIZE) {
      showError(`"${file.name}" is larger than 10MB.`);
      continue;
    }
    if (selectedFiles.length >= MAX_PHOTOS) {
      showError(`You can attach up to ${MAX_PHOTOS} photos.`);
      break;
    }
    selectedFiles.push(file);
  }

  renderPreviews();
});

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  clearError();

  const text = problemInput.value.trim();
  if (text.length < 3) {
    showError('Please describe your problem first.');
    problemInput.focus();
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = 'Submitting...';

  try {
    const fd = new FormData();
    fd.append('problem', text);
    fd.append('name', nameInput.value.trim());
    fd.append('contact', contactInput.value.trim());
    fd.append('website', websiteField.value);
    for (const file of selectedFiles) {
      fd.append('photos', file);
    }

    const res = await fetch('/api/submissions', {
      method: 'POST',
      body: fd,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Could not submit. Please try again.');
    }

    problemInput.value = '';
    nameInput.value = '';
    contactInput.value = '';
    selectedFiles = [];
    renderPreviews();
    formSection.hidden = true;
    successSection.hidden = false;
  } catch (err) {
    showError(err.message || 'Something went wrong. Please try again.');
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Submit';
  }
});

anotherBtn.addEventListener('click', () => {
  successSection.hidden = true;
  formSection.hidden = false;
  clearError();
  problemInput.focus();
});
