const field = document.getElementById('candidate');
field.form.addEventListener('submit', () => { field.value = field.value.trim(); });
